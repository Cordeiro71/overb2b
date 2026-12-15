import type { PoolClient } from 'pg';

// Both entry points share the same transaction lock, even when only the company is known.
export async function alreadyQualified(
  tx: PoolClient,
  org: string,
  client: string,
  at: string,
  thread?: string,
  company?: string,
) {
  const minute = new Date(Math.floor(Date.parse(at) / 60000) * 60000).toISOString();
  if (!company && thread) {
    const r = await tx.query(
      'select company_id from threads t join leads l on t.lead_id=l.id where t.id=$1 and t.organization_id=$2 and t.client_id=$3',
      [thread, org, client],
    );
    company = r.rows[0]?.company_id;
  }
  await tx.query('select pg_advisory_xact_lock(hashtextextended($1,0))', [
    [org, client, company ? 'company' + company : 'thread' + thread, minute].join('/'),
  ]);
  const result = await tx.query(
    `select 1 from commercial_outcomes where organization_id=$1 and client_id=$2 and kind='qualified'
 and (thread_id=$3 or company_id=$4) and at_time>=$5::timestamptz and at_time<$5::timestamptz+interval '1 minute' limit 1`,
    [org, client, thread, company, minute],
  );
  return !!result.rowCount;
}
export async function completeMeeting(tx: PoolClient, org: string, thread: string, at: string) {
  await tx.query(
    `update commitments set status='done',updated_at=now() where organization_id=$1 and thread_id=$2 and status='open'
 and action='Registrar resultado da reunião' and date_trunc('minute',due_at)=date_trunc('minute',$3::timestamptz)`,
    [org, thread, at],
  );
}
