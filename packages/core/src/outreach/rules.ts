import type { PoolClient } from 'pg';

// One bounce in a small sample is noise. Pause on a pattern, then judge again from zero after a reactivation.
export const BOUNCE_MIN_SENT = 20;
export const BOUNCE_MIN_EVENTS = 3;
export const maxBounceRate = () => Number(process.env.MAX_BOUNCE_RATE_PERCENT || 2);

// Addresses in these domains belong to unrelated people. Never treat them as one company.
const SHARED_DOMAINS = new Set(
  (
    'gmail.com googlemail.com hotmail.com hotmail.com.br outlook.com outlook.com.br live.com live.com.br msn.com ' +
    'yahoo.com yahoo.com.br ymail.com icloud.com me.com mac.com aol.com proton.me protonmail.com gmx.com zoho.com ' +
    'uol.com.br bol.com.br terra.com.br ig.com.br globo.com globomail.com r7.com oi.com.br zipmail.com.br ' +
    'superig.com.br veloxmail.com.br brturbo.com.br'
  ).split(' '),
);
export function companyDomain(email: string | null | undefined): string | null {
  const domain = email?.split('@')[1]?.trim().toLowerCase();
  return domain && domain.includes('.') && !SHARED_DOMAINS.has(domain) ? domain : null;
}

/** Registers one bounce against the sending mailbox and pauses it when the recent window shows a pattern. */
export async function registerBounce(
  tx: Pick<PoolClient, 'query'>,
  input: { organizationId: string; clientId: string; mailboxId: string },
) {
  await tx.query('update mailboxes set bounced_total=bounced_total+1,updated_at=now() where id=$1', [
    input.mailboxId,
  ]);
  await tx.query(
    `insert into daily_stats (organization_id,client_id,mailbox_id,stat_date,bounces)
     values ($1,$2,$3,current_date,1) on conflict (mailbox_id,stat_date)
     do update set bounces=daily_stats.bounces+1`,
    [input.organizationId, input.clientId, input.mailboxId],
  );
  await refreshBounceRate(tx, input.mailboxId);
}

/** Recomputes the rate since the last reactivation. Without a mailbox id, reviews every mailbox. */
export async function refreshBounceRate(tx: Pick<PoolClient, 'query'>, mailboxId: string | null = null) {
  await tx.query(
    `with recent as (
       select id,sent_total-bounce_base_sent sent,bounced_total-bounce_base_bounced bounced from mailboxes
       where $1::bigint is null or id=$1
     ), rated as (
       select id,sent,bounced,least(999,coalesce(round(bounced*100.0/nullif(sent,0),2),0)) rate from recent
     )
     update mailboxes m set bounce_rate=r.rate,
       status=case when r.sent>=$3 and r.bounced>=$4 and r.rate>=$2 and m.status in ('warming','ready','active')
         then 'paused_bounce' else m.status end,
       last_error=case when r.sent>=$3 and r.bounced>=$4 and r.rate>=$2 and m.status in ('warming','ready','active')
         then 'Pausada: '||r.bounced||' devoluções em '||r.sent||' envios. Revise a lista antes de reativar.'
         else m.last_error end
     from rated r where r.id=m.id and (m.bounce_rate is distinct from r.rate
       or (r.sent>=$3 and r.bounced>=$4 and r.rate>=$2 and m.status in ('warming','ready','active')))`,
    [mailboxId, maxBounceRate(), BOUNCE_MIN_SENT, BOUNCE_MIN_EVENTS],
  );
}
