import { z } from 'zod';
import { ImapFlow } from 'imapflow';
import { encryptJson, platformKeys, query, saveMailbox, type MailboxCredentials } from '@overb2b/core';
import { reserveMailbox } from './access';
import { HttpError } from './auth';
import { assertPublicMailHost } from './mail-host';
import { testSmtpCredentials } from './smtp-direct';

export const MANAGED =
  'Esta caixa é gerenciada pela OverRoi. Fale com o suporte para mudar o acesso, o envio ou remover.';

export const mailboxSchema = z.object({
  guide: z.boolean().optional(),
  clientId: z.string().nullable().optional(),
  email: z.string().email('E-mail inválido'),
  displayName: z.string().min(1, 'Informe o nome de exibição'),
  provider: z.enum(['google', 'microsoft', 'smtp']).default('smtp'),
  smtpHost: z.string().trim().min(2),
  smtpPort: z.coerce.number().int().min(1).max(65535).default(587),
  smtpSecure: z.boolean().default(false),
  imapHost: z.string().trim().min(2),
  imapPort: z.coerce.number().int().min(1).max(65535).default(993),
  imapSecure: z.boolean().default(true),
  username: z.string().trim().min(1),
  password: z.string().min(1).max(400),
  dailyLimit: z.coerce.number().int().min(1).max(200).default(25),
  warmupEnabled: z.boolean().default(true),
  warmupMode: z.enum(['native', 'external', 'off']).default('native'),
  warmupDailyTarget: z.coerce.number().int().min(0).max(60).default(20),
  warmupRampPerDay: z.coerce.number().int().min(1).max(10).default(2),
  isSeedPool: z.boolean().default(false),
  skipWarmupLock: z.boolean().default(false),
});
export type MailboxInput = z.infer<typeof mailboxSchema>;

type Connection =
  | { ok: true; smtp: true; imap: true }
  | { ok: false; smtp: boolean; imap: false | null; error: string };

/** Autentica sem enviar e sem baixar mensagens ou alterar o estado de leitura. */
export async function checkMailboxConnection(
  organizationId: string, email: string, credentials: MailboxCredentials,
): Promise<Connection> {
  if (!credentials.username?.trim() || !credentials.password)
    return { ok: false, smtp: false, imap: null, error: 'Informe o usuário e a senha de envio.' };
  try {
    await assertPublicMailHost(credentials.smtpHost, credentials.imapHost);
  } catch {
    throw new HttpError('Confira os endereços dos servidores de envio e leitura.', 400);
  }
  const user = credentials.username.trim();
  const release = await reserveMailbox(organizationId, email,
    user.includes('@') ? user : user + '@' + credentials.smtpHost);
  const result = await authenticateMailbox(credentials);
  if (result.ok) await release();
  return result;
}

async function authenticateMailbox(credentials: MailboxCredentials): Promise<Connection> {
  const smtp = await testSmtpCredentials(credentials);
  if (!smtp.ok)
    return { ok: false, smtp: false, imap: null, error: smtp.error || 'Não conseguimos confirmar o envio.' };

  try {
    const client = new ImapFlow({
      host: credentials.imapHost,
      port: credentials.imapPort,
      secure: credentials.imapSecure,
      doSTARTTLS: credentials.imapSecure ? undefined : true,
      auth: { user: credentials.username, pass: credentials.password },
      logger: false,
      disableAutoIdle: true,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 10_000,
    });
    client.on('error', () => client.close());
    try {
      await client.connect();
      // PREAUTH não confirma a senha informada.
      if (client.authenticated !== credentials.username) throw new Error();
      await client.mailboxOpen('INBOX', { readOnly: true });
    } finally {
      client.close();
    }
    return { ok: true, smtp: true, imap: true };
  } catch {
    return {
      ok: false, smtp: true, imap: false,
      error: 'O envio funciona, mas não conseguimos ler as respostas. Confira o acesso IMAP no provedor.',
    };
  }
}

export class MailboxAccessError extends HttpError {
  constructor(readonly result: Extract<Connection, { ok: false }>) {
    super(result.error, 422);
  }

  response() {
    const { error, ...connection } = this.result;
    return Response.json({ error, connection }, { status: this.status });
  }
}

/** Without the external service, the mailbox warms up in the network of the app. */
export async function warmupMode(
  wanted: MailboxInput['warmupMode'],
): Promise<MailboxInput['warmupMode']> {
  return wanted === 'external' && !(await platformKeys()).mailiveryApiKey ? 'native' : wanted;
}

/** Connects a mailbox, or reconnects one that was removed. `managed` marks the ones delivered by the operator. */
export async function connectMailbox(organizationId: string, body: MailboxInput, managed = false) {
  const email = body.email.trim().toLowerCase();
  const credentials: MailboxCredentials = {
    smtpHost: body.smtpHost.trim(),
    smtpPort: body.smtpPort,
    smtpSecure: body.smtpSecure,
    imapHost: body.imapHost.trim(),
    imapPort: body.imapPort,
    imapSecure: body.imapSecure,
    username: body.username.trim(),
    password: body.password,
  };
  const connection = await checkMailboxConnection(organizationId, email, credentials);
  if (!connection.ok) throw new MailboxAccessError(connection);
  if (managed) {
    // Delivering again replaces the access. The history, the client and the warmup stay as they are.
    const { rows } = await query<{ id: string; email: string; status: string; dns_score: number }>(
      `update mailboxes set credentials_enc=$3,daily_limit=$4,display_name=$5,last_error=null,updated_at=now(),
         status=case when $6::boolean and status in ('warming','error') then 'ready'
           when status='error' then case when warmup_started_at<=now()-interval '14 days' then 'ready' else 'warming' end
           else status end
       where organization_id=$1 and lower(email)=$2 and managed and archived_at is null
       returning id,email,status,dns_score`,
      [
        organizationId,
        email,
        encryptJson(credentials),
        body.dailyLimit,
        body.displayName.trim(),
        body.skipWarmupLock,
      ],
    );
    if (rows[0]) return { mailbox: rows[0], dnsScore: rows[0].dns_score, connection };
  }
  const saved = await saveMailbox({
    organizationId,
    accessChecked: body.guide && !managed,
    clientId: body.clientId || null,
    email,
    displayName: body.displayName,
    provider: body.provider,
    credentials,
    dailyLimit: body.dailyLimit,
    ready: body.skipWarmupLock,
    warmupMode: body.warmupEnabled ? await warmupMode(body.warmupMode) : 'off',
    warmupDailyTarget: body.warmupDailyTarget,
    warmupRampPerDay: body.warmupRampPerDay,
    isSeedPool: body.isSeedPool,
    managed,
  });
  if (!saved)
    throw new HttpError(
      'Esta caixa já está conectada. Use Editar para trocar a senha ou o cliente.',
      409,
    );
  return { mailbox: saved, dnsScore: saved.dnsScore, connection };
}
