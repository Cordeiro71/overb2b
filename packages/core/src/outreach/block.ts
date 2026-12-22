import type { PoolClient } from 'pg';
import { extractDomainFromEmail } from '../email/dns.js';

/** Stops every campaign and flow for one address of a client, or of all clients when it is null, for good. */
export async function blockAddress(
  tx: Pick<PoolClient, 'query'>,
  org: string,
  client: string | null,
  email: string,
  bounce: boolean,
  reason = bounce ? 'hard_bounce' : 'unsubscribe',
) {
  const status = bounce ? 'bounced' : 'unsubscribed';
  await tx.query(
    `insert into suppression_list (organization_id,client_id,email,domain,reason)
     values ($1,$2,$3,$4,$5) on conflict do nothing`,
    [org, client, email, extractDomainFromEmail(email), reason],
  );
  await tx.query(
    `update leads set status=$4, updated_at=now(),
       validation_status=case when $4='bounced' then 'invalid' else validation_status end
     where organization_id=$1 and ($2::bigint is null or client_id=$2) and lower(email)=$3 and status <> 'unsubscribed'`,
    [org, client, email, status],
  );
  await tx.query(
    `update campaign_leads cl set status=$4, locked_at=null, locked_by=null, updated_at=now()
     from leads l where cl.lead_id=l.id and l.organization_id=$1 and ($2::bigint is null or l.client_id=$2)
       and lower(l.email)=$3 and cl.status in ('queued','in_progress','paused','replied')`,
    [org, client, email, status],
  );
  await tx.query(
    `update automation_runs r set status='exited', outcome=$4, exit_reason=$4, finished_at=now(),
       locked_at=null, locked_by=null, waiting_for_reply=false, updated_at=now()
     from leads l where r.lead_id=l.id and l.organization_id=$1 and ($2::bigint is null or l.client_id=$2)
       and lower(l.email)=$3 and r.status in ('active','waiting')`,
    [org, client, email, status],
  );
}
