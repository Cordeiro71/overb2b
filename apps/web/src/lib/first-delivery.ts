import nodemailer from 'nodemailer';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import {
  decryptJson,
  query,
  withTransaction,
  type MailboxCredentials,
  type SessionPayload,
} from '@overb2b/core';
import { HttpError } from './auth';
import { assertPublicMailHost } from './mail-host';

type Confirmation = { clientId: string; attempt: string };
type Preview = { clientId: string; campaignId: string; mailboxId: string; revision: string };
type Message = {
  sender: string;
  display_name: string;
  credentials_enc: string;
  subject: string;
  body: string;
};
type Outcome = 'accepted' | 'failed' | 'unknown';
const address = z.string().max(254).email();
const changed = 'A caixa ou a campanha mudou. Confira a prévia novamente.';
const uncertain = 'Ainda não sabemos se saiu. Confira sua caixa antes de repetir.';
const refused = 'O teste não foi enviado. Confira o acesso da caixa e a resposta do provedor.';

// Todas as reservas da pessoa passam pela mesma linha, mesmo em clientes diferentes.
async function lockUser(tx: PoolClient, session: SessionPayload, sending: boolean) {
  const {
    rows: [person],
  } = await tx.query<{ email: string; plan_active: boolean }>(
    `select u.email,o.plan_active from users u join organizations o on o.id=u.organization_id
     where u.id=$1 and u.organization_id=$2 and u.session_version=$3 and u.is_active
       and u.role in ('admin','owner') and u.email_verified_at is not null and u.email=$4
       and coalesce(o.overroi_account_status,'active')<>'blocked'
     for update of u for share of o`,
    [session.userId, session.organizationId, session.sessionVersion ?? 1, session.email],
  );
  if (!person || session.role === 'member' || !address.safeParse(person.email).success) {
    throw new HttpError('Confira sua conta, o e-mail verificado e a permissão para fazer o teste.', 403);
  }
  if (sending && !person.plan_active) throw new HttpError('Seu plano precisa incluir caixas de e-mail.', 402);
  return person.email;
}

async function currentPreview(tx: PoolClient, session: SessionPayload, input: Preview) {
  const {
    rows: [message],
  } = await tx.query<Message>(
    `select m.email sender,m.display_name,m.credentials_enc,cs.subject_template subject,cs.body_template body
     from first_drafts d
     join clients cl on cl.id=d.client_id and cl.organization_id=d.organization_id and cl.status='active'
     join mailboxes m on m.id=d.mailbox_id and m.organization_id=d.organization_id and m.client_id=cl.id
       and m.archived_at is null and m.status in ('warming','ready','active') and m.access_checked_at is not null
     join campaigns c on c.id=d.campaign_id and c.organization_id=d.organization_id and c.client_id=cl.id
       and c.status='draft'
     join campaign_steps cs on cs.campaign_id=c.id and cs.step_order=1 and cs.xmin::text=d.step_version
     where d.organization_id=$1 and d.user_id=$2 and d.client_id=$3 and d.mailbox_id=$4
       and d.campaign_id=$5 and d.revision=$6
       and not exists (select 1 from campaign_steps where campaign_id=c.id and step_order<>1)
       and not exists (select 1 from campaign_leads where campaign_id=c.id)
     for update of d for share of cl,m,c,cs`,
    [
      session.organizationId,
      session.userId,
      input.clientId,
      input.mailboxId,
      input.campaignId,
      input.revision,
    ],
  );
  if (
    !message ||
    !address.safeParse(message.sender).success ||
    !message.subject.trim() ||
    /[\r\n]/.test(message.subject) ||
    !message.body.trim()
  )
    throw new HttpError(changed, 409);
  return message;
}

// Depois da chamada ao provedor, só uma recusa explícita permite afirmar que não saiu.
async function deliver(message: Message, recipient: string): Promise<Outcome> {
  let submitted = false;
  try {
    const credentials = decryptJson<MailboxCredentials>(message.credentials_enc);
    if (!credentials.username?.trim() || !credentials.password) return 'failed';
    await assertPublicMailHost(credentials.smtpHost);
    const options = {
      host: credentials.smtpHost,
      port: credentials.smtpPort,
      secure: credentials.smtpSecure,
      forceAuth: true,
      requireTLS: !credentials.smtpSecure,
      auth: { user: credentials.username, pass: credentials.password },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
      disableFileAccess: true,
      disableUrlAccess: true,
    };
    const transport = nodemailer.createTransport(options);
    try {
      submitted = true;
      const info = await transport.sendMail({
        messageId: `<overb2b-first.${crypto.randomUUID()}@${message.sender.split('@')[1]}>`,
        headers: { 'X-OverB2B-First-Test': '1' },
        from: { name: message.display_name, address: message.sender },
        to: { name: '', address: recipient },
        envelope: { from: message.sender, to: [recipient] },
        subject: '[Teste] ' + message.subject,
        text: message.body,
      });
      const accepted = info.accepted?.[0];
      if (!info.accepted?.length && info.rejected?.length) return 'failed';
      return info.accepted?.length === 1 &&
        !info.rejected?.length &&
        !info.pending?.length &&
        (typeof accepted === 'string' ? accepted : accepted?.address) === recipient
        ? 'accepted'
        : 'unknown';
    } finally {
      transport.close();
    }
  } catch (err) {
    const error = err as { code?: string; responseCode?: number } | null;
    const code = error?.responseCode ?? 0;
    return !submitted || error?.code === 'EAUTH' || (code >= 400 && code < 600) ? 'failed' : 'unknown';
  }
}

export async function sendFirstTest(session: SessionPayload, input: Preview & Confirmation): Promise<void> {
  if (process.env.DRY_RUN_MODE?.trim().toLowerCase() === 'true') {
    throw new HttpError('O envio de testes está desativado no modo de simulação.', 409);
  }
  const { organizationId, userId } = session;
  const { clientId, campaignId, mailboxId, revision, attempt } = input;
  const scope = [organizationId, userId, clientId, attempt];
  const reserved = await withTransaction(async (tx) => {
    const recipient = await lockUser(tx, session, true);
    const {
      rows: [existing],
    } = await tx.query<{ state: string }>(
      `select state from first_delivery where organization_id=$1 and user_id=$2 and client_id=$3
       and attempt=$4 and campaign_id=$5 and mailbox_id=$6 and revision=$7`,
      [...scope, campaignId, mailboxId, revision],
    );
    if (existing) {
      if (existing.state === 'failed') throw new HttpError(refused, 422);
      if (existing.state === 'unknown') throw new HttpError(uncertain, 409);
      return null;
    }
    const message = await currentPreview(tx, session, input);
    const recent = await tx.query(
      `select 1 from first_delivery where organization_id=$1 and user_id=$2
       and sent_at>now()-interval '24 hours' limit 1`,
      [organizationId, userId],
    );
    if (recent.rowCount) throw new HttpError('Você já pediu um teste nas últimas 24 horas.', 429);
    const inserted = await tx.query(
      `insert into first_delivery(organization_id,user_id,client_id,attempt,campaign_id,mailbox_id,revision,state)
       values($1,$2,$3,$4,$5,$6,$7,'sending') on conflict (attempt) do nothing`,
      [...scope, campaignId, mailboxId, revision],
    );
    if (!inserted.rowCount) throw new HttpError('Confira a tentativa de envio na prévia.', 409);
    return { message, recipient };
  });
  if (!reserved) return;

  // A reserva precisa estar confirmada antes do SMTP. Uma queda nunca aciona outro envio.
  const state = await deliver(reserved.message, reserved.recipient);
  const result = await query(
    `update first_delivery set state=$5 where organization_id=$1 and user_id=$2 and client_id=$3
       and attempt=$4 and state='sending'`,
    [...scope, state],
  ).catch(() => null);
  if (!result?.rowCount || state === 'unknown') throw new HttpError(uncertain, 409);
  if (state === 'failed') throw new HttpError(refused, 422);
}

export async function confirmFirstTest(session: SessionPayload, input: Confirmation): Promise<void> {
  const { organizationId, userId } = session;
  const scope = [organizationId, userId, input.clientId];
  await withTransaction(async (tx) => {
    await lockUser(tx, session, false);
    const {
      rows: [delivery],
    } = await tx.query<Preview & { state: string }>(
      `select state,client_id "clientId",campaign_id "campaignId",mailbox_id "mailboxId",revision
       from first_delivery where organization_id=$1 and user_id=$2 and client_id=$3 and attempt=$4
         and sent_at>now()-interval '7 days' for update`,
      [...scope, input.attempt],
    );
    if (delivery?.state === 'confirmed') return;
    if (delivery?.state !== 'accepted')
      throw new HttpError('Ainda não há um envio aceito para confirmar.', 409);
    await currentPreview(tx, session, delivery);
    await tx.query(
      `update first_delivery set state='confirmed',confirmed_at=now()
       where organization_id=$1 and user_id=$2 and client_id=$3 and attempt=$4`,
      [...scope, input.attempt],
    );
    await tx.query(
      `update first_drafts set completed_at=coalesce(completed_at,now())
       where organization_id=$1 and user_id=$2 and client_id=$3`,
      scope,
    );
    await tx.query(
      `update first_clients set reopened=false,completed_at=coalesce(completed_at,now())
       where organization_id=$1 and user_id=$2 and client_id=$3`,
      scope,
    );
    const guide = await tx.query(
      `update first_guide set completed_at=coalesce(completed_at,now()),reopened=false
       where organization_id=$1 and user_id=$2`,
      [organizationId, userId],
    );
    if (!guide.rowCount) throw new HttpError('Abra os primeiros passos e confira o envio.', 409);
  });
}
