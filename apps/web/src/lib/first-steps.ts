import { randomUUID } from 'node:crypto';
import {
  decryptJson,
  query,
  withTransaction,
  type MailboxCredentials,
  type SessionPayload,
} from '@overb2b/core';
import { HttpError } from './auth';
import type { FirstBox, FirstSteps } from './first-steps-types';
import { checkMailboxConnection, MailboxAccessError } from './mailboxes';

const lost = () => new HttpError('Selecione um cliente ativo da sua equipe.', 404);
const stale = () => new HttpError('O rascunho mudou. Abra novamente para conferir a versão salva.', 409);

const draftSql = `
  select c.id as "campaignId",c.name,d.mailbox_id as "mailboxId",d.revision,
    cs.subject_template as subject,cs.body_template as body
  from first_drafts d join campaigns c on c.id=d.campaign_id and c.organization_id=d.organization_id
    and c.client_id=d.client_id and c.status='draft'
  join campaign_steps cs on cs.campaign_id=c.id and cs.step_order=1 and cs.xmin::text=d.step_version
  where d.organization_id=$1 and d.user_id=$2 and d.client_id=$3
    and not exists(select 1 from campaign_leads where campaign_id=c.id)
    and not exists(select 1 from campaign_steps where campaign_id=c.id and step_order<>1)`;

// A consulta rápida das contas antigas não carrega conteúdo, caixas ou plano.
export async function firstSteps(
  session: SessionPayload,
  requested: string | null,
  action?: 'dismiss' | 'reopen' | 'result',
): Promise<FirstSteps> {
  const { organizationId, userId } = session;
  const who = [organizationId, userId];
  const {
    rows: [person],
  } = await query(
    `
    select o.name,u.role,case when u.email_verified_at is not null and u.email=$4 then u.email end as email,
      g.user_id is not null as started,g.dismissed_at,g.completed_at,g.reopened,
      available.ids as clients, f.client_id is not null as scoped,
      f.dismissed_at as hidden,f.completed_at as finished,f.reopened as resumed,
      case when g.user_id is null then
        u.created_at >= (select applied_at from schema_migrations where version='017_first_steps.sql')
        and (u.role<>'owner' or (
          not exists(select 1 from campaigns where organization_id=o.id)
          and not exists(select 1 from leads where organization_id=o.id)
          and not exists(select 1 from mailboxes where organization_id=o.id)))
      end as fresh
    from users u join organizations o on o.id=u.organization_id
    left join first_guide g on g.organization_id=o.id and g.user_id=u.id
    cross join lateral (select array(select id::text from clients where organization_id=o.id
      and status='active' and ($3::bigint is null or id=$3) limit 2) as ids) available
    left join first_clients f on f.organization_id=o.id and f.user_id=u.id
      and cardinality(available.ids)=1 and f.client_id=available.ids[1]::bigint
    where o.id=$1 and u.id=$2 and u.is_active and u.session_version=$5
      and o.overroi_account_status is distinct from 'blocked'`,
    [...who, requested, session.email, session.sessionVersion ?? 1],
  );
  if (!person || person.role !== session.role) throw new HttpError('Confira o acesso à sua equipe.', 403);
  if (requested && !person.clients.length) throw lost();
  const clientId: string | null = person.clients.length === 1 ? person.clients[0] : null;
  const member = person.role === 'member';
  const completed = clientId ? !!person.finished : !!person.completed_at;
  const active = person.scoped
    ? !person.hidden && (!completed || person.resumed)
    : person.started
      ? !person.dismissed_at && !person.completed_at && (!clientId || !person.reopened)
      : !!person.fresh;
  const visible = action === 'reopen' || (!action && active);
  const state: FirstSteps = {
    available: true,
    visible,
    completed,
    organization: person.name,
    member,
    clientId,
    email: member ? null : person.email,
    boxes: [],
    draft: null,
    test: null,
    retryAt: null,
  };
  if (!visible && !action) return state;
  if (action === 'dismiss' || action === 'reopen') {
    await query(
      `insert into first_guide(organization_id,user_id,dismissed_at,reopened)
      values($1,$2,case when $3 then now() end,not $3)
      on conflict(organization_id,user_id) do update
      set dismissed_at=excluded.dismissed_at,reopened=excluded.reopened
      where $4::bigint is null`,
      [...who, action === 'dismiss', clientId],
    );
  } else if (!person.started) {
    await query('insert into first_guide(organization_id,user_id) values($1,$2) on conflict do nothing', who);
  }
  if (!clientId) return state;
  const scope = [...who, clientId];
  if (action === 'dismiss' || action === 'reopen' || !person.scoped)
    await query(
      `insert into first_clients(organization_id,user_id,client_id,dismissed_at,reopened)
      values($1,$2,$3,case when $4 then now() end,$5)
      on conflict(organization_id,user_id,client_id) do update set dismissed_at=excluded.dismissed_at,
        reopened=excluded.reopened where $6`,
      [...scope, action === 'dismiss', action === 'reopen', !!action],
    );
  if (action === 'dismiss') return state;
  state.draft = (await query<NonNullable<FirstSteps['draft']>>(draftSql, scope)).rows[0] ?? null;
  if (member) {
    if (state.draft) state.draft.mailboxId = null;
    return state;
  }
  state.boxes = (
    await query<FirstBox>(
      `
    select id,email,status,access_checked_at is not null as verified,
      warmup_started_at + interval '14 days' as "readyAt",dns_score as "dnsScore",
      dns_checked_at as "dnsCheckedAt",dns_health as "dnsHealth",
      exists(select 1 from leads where organization_id=$1 and client_id=$2) as "hasContacts"
    from mailboxes where organization_id=$1 and client_id=$2 and archived_at is null
      and status in ('warming','ready','active') order by access_checked_at desc nulls last,id`,
      [organizationId, clientId],
    )
  ).rows;
  // Um limite por pessoa, mas a confirmação continua disponível no cliente original.
  const {
    rows: [recent],
  } = await query(
    `
    select (select sent_at+interval '24 hours' from first_delivery where organization_id=$1
              and user_id=$2 and sent_at>now()-interval '24 hours' order by sent_at desc limit 1) as retry,
      (select json_build_object('attempt',attempt,'state',case when state='sending' and
         sent_at<now()-interval '3 minutes' then 'unknown' else state end,
         'sentAt',sent_at,'mailboxId',mailbox_id::text,'campaignId',campaign_id::text,'revision',revision)
       from first_delivery where organization_id=$1 and user_id=$2 and client_id=$3
         and sent_at>now()-interval '7 days' and revision=$4 order by sent_at desc limit 1) as test`,
    [...scope, state.draft?.revision ?? null],
  );
  state.retryAt = recent.retry;
  if (recent.test && state.boxes.some((b) => b.id === recent.test.mailboxId)) state.test = recent.test;
  return state;
}

export async function checkFirstBox(session: SessionPayload, clientId: string, mailboxId: string) {
  const args = [session.organizationId, clientId, mailboxId];
  const {
    rows: [box],
  } = await query(
    `select m.email,m.credentials_enc from mailboxes m join clients c
    on c.id=m.client_id and c.organization_id=m.organization_id join organizations o on o.id=c.organization_id
    where m.organization_id=$1 and m.client_id=$2 and m.id=$3 and c.status='active'
      and m.archived_at is null and m.status in ('warming','ready','active')
      and o.overroi_account_status is distinct from 'blocked'`,
    args,
  );
  if (!box) throw lost();
  const result = await checkMailboxConnection(
    session.organizationId,
    box.email,
    decryptJson<MailboxCredentials>(box.credentials_enc),
  );
  if (
    !(
      await query(
        `update mailboxes set access_checked_at=case when $5 then now() end
    where organization_id=$1 and client_id=$2 and id=$3 and credentials_enc=$4 and archived_at is null`,
        [...args, box.credentials_enc, result.ok],
      )
    ).rowCount
  )
    throw lost();
  if (!result.ok) throw new MailboxAccessError(result);
  await query(
    `update first_clients set checked_at=coalesce(checked_at,now())
    where organization_id=$1 and user_id=$2 and client_id=$3`,
    [session.organizationId, session.userId, clientId],
  );
}

type Save = {
  clientId: string;
  campaignId: string | null;
  revision: string | null;
  mailboxId?: string | null;
  subject: string;
  body: string;
};

export async function saveFirstDraft(session: SessionPayload, input: Save) {
  const { organizationId, userId } = session;
  const { clientId, subject, body, mailboxId } = input;
  const scope = [organizationId, userId, clientId];
  const member = session.role === 'member';
  if (member && mailboxId) throw new HttpError('A equipe escolhe a caixa na revisão.', 403);
  await withTransaction(async (tx) => {
    const current = await tx.query(
      `select u.id from users u join first_clients f
        on f.organization_id=u.organization_id and f.user_id=u.id
      join clients c on c.id=f.client_id and c.organization_id=f.organization_id
      join organizations o on o.id=c.organization_id
      where u.organization_id=$1 and u.id=$2 and c.id=$3 and u.is_active and u.role=$4
        and u.session_version=$5 and c.status='active' and o.overroi_account_status is distinct from 'blocked'
      for update of u for share of c`,
      [...scope, session.role, session.sessionVersion ?? 1],
    );
    if (!current.rowCount) throw lost();
    if (
      !member &&
      (!mailboxId ||
        !(
          await tx.query(
            `select 1 from mailboxes
      where organization_id=$1 and client_id=$2 and id=$3 and archived_at is null
        and access_checked_at is not null and status in ('warming','ready','active') for share`,
            [organizationId, clientId, mailboxId],
          )
        ).rowCount)
    )
      throw new HttpError('Confira o envio e a leitura desta caixa.', 409);
    const {
      rows: [draft],
    } = await tx.query(draftSql + ' for update of c,cs,d', scope);
    if ((draft?.campaignId ?? null) !== input.campaignId || (draft?.revision ?? null) !== input.revision)
      throw stale();
    const campaignId =
      draft?.campaignId ??
      (
        await tx.query(
          `insert into campaigns (organization_id,client_id,name) values ($1,$2,$3) returning id`,
          [organizationId, clientId, subject],
        )
      ).rows[0].id;
    const {
      rows: [step],
    } = await tx.query(
      `insert into campaign_steps
      (campaign_id,step_order,subject_template,body_template) values ($1,1,$2,$3)
      on conflict(campaign_id,step_order) do update set subject_template=$2,body_template=$3
      returning xmin::text as version`,
      [campaignId, subject, body],
    );
    await tx.query(
      `insert into first_drafts
        (organization_id,user_id,client_id,campaign_id,mailbox_id,revision,step_version,completed_at)
      values($1,$2,$3,$4,$5,$6,$7,case when $8 then now() end)
      on conflict(organization_id,user_id,client_id) do update set campaign_id=$4,mailbox_id=$5,
        revision=$6,step_version=$7,completed_at=excluded.completed_at`,
      [...scope, campaignId, mailboxId ?? null, randomUUID(), step.version, member],
    );
    await tx.query(
      `update first_clients set saved_at=coalesce(saved_at,now()),reopened=case when $4 then false else reopened end,
      completed_at=case when $4 then coalesce(completed_at,now()) else completed_at end
      where organization_id=$1 and user_id=$2 and client_id=$3`,
      [...scope, member],
    );
    if (member)
      await tx.query(
        `update first_guide set completed_at=coalesce(completed_at,now()),reopened=false
       where organization_id=$1 and user_id=$2`,
        [organizationId, userId],
      );
  });
}
