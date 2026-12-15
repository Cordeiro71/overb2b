import type { PoolClient } from 'pg';
import { getPool, query } from '../db/pool.js';
import { todayQueue } from '../recovery/today.js';
import { inferReason, isRefusal } from '../recovery/signals.js';

type Queue = Awaited<ReturnType<typeof todayQueue>>;
export async function observe(org: string, items: Queue, db: Pick<PoolClient, 'query'> = getPool()) {
  if (!items.length) return;
  await db.query(
    `insert into recovery_cases(organization_id,client_id,thread_id,company_id,item_key,reason,source,owner_id,offer,review)
 select $1,t.client_id,t.id,l.company_id,x.key,x.reason,x.source,coalesce(x.owner,p.owner_id),coalesce(p.offer,''),x.review
 from jsonb_to_recordset($2::jsonb) x(id bigint,key text,reason text,source text,owner bigint,review boolean)
 join threads t on t.id=x.id and t.organization_id=$1
 left join leads l on l.id=t.lead_id and l.client_id=t.client_id
 left join commercial_profiles p on p.client_id=t.client_id
 where not exists(select 1 from recovery_cases k where k.thread_id=t.id and k.item_key=x.key)
 on conflict do nothing`,
    [
      org,
      JSON.stringify(
        items.map(({ id, key, ownerId, reason, source, review }) => ({
          id,
          key,
          owner: ownerId,
          reason,
          source,
          review,
        })),
      ),
    ],
  );
}

export async function pilotMetrics(org: string, client: string) {
  const args = [org, client];
  const { rows } = await query(
    `select k.thread_id,k.company_id,k.useful,k.review,k.first_seen,
  (date_trunc('week',(now()-interval '24 hours') at time zone 'America/Sao_Paulo')::date-
   date_trunc('week',k.first_seen at time zone 'America/Sao_Paulo')::date)/7 week_age,
  exists(select 1 from commercial_outcomes o where o.thread_id=k.thread_id and o.kind='positive'
    and exists(select 1 from recovery_actions a where a.thread_id=k.thread_id and a.item_key=k.item_key and a.action='reply'
     and a.created_at<=now()-interval '14 days' and o.at_time between a.created_at and a.created_at+interval '14 days')) confirmed_positive,
  exists(select 1 from recovery_actions a where a.thread_id=k.thread_id and a.item_key=k.item_key
    and a.created_at between k.first_seen and k.first_seen+interval '24 hours'
    and (a.action='reply' or a.action='meeting' and a.details->>'outcome' in ('held','qualified') and (a.details->>'at')::timestamptz>=k.first_seen)) acted,
  (select min(a.created_at) from recovery_actions a where a.thread_id=k.thread_id and a.item_key=k.item_key and a.action='reply') replied,
  (select min(o.at_time) from commercial_outcomes o where o.thread_id=k.thread_id and o.kind='qualified'
   and o.at_time between k.first_seen and k.first_seen+interval '30 days') qualified
  from recovery_cases k where k.organization_id=$1 and k.client_id=$2 and k.first_seen>=now()-interval '90 days'`,
    args,
  );
  const replies = await query(
    `select k.company_id,m.body_text,m.sent_at,m.auto_reply from recovery_cases k
    join recovery_actions a on a.thread_id=k.thread_id and a.item_key=k.item_key and a.action='reply'
    join conversation_messages m on m.thread_id=k.thread_id and m.direction='inbound'
    and m.sent_at>a.created_at and m.sent_at<=a.created_at+interval '14 days'
    where k.organization_id=$1 and k.client_id=$2 and k.first_seen>=now()-interval '90 days'
    and not k.review and a.created_at<=now()-interval '14 days' and k.company_id is not null`,
    args,
  );
  const positive = new Set(
    replies.rows
      .filter(
        (m) =>
          !m.auto_reply &&
          !isRefusal(m.body_text || '') &&
          ['proposal', 'interest', 'return'].includes(
            inferReason(m.body_text || '', m.sent_at, '', false)?.reason || '',
          ),
      )
      .map((m) => m.company_id),
  );
  const ready = rows.filter((r) => !r.review);
  for (const r of ready) if (r.company_id && r.confirmed_positive) positive.add(r.company_id);
  const weeks = [2, 1].map((age) => {
    const cohort = ready.filter((r) => r.week_age === age);
    const judged = cohort.filter((r) => r.useful != null);
    return {
      items: cohort.length,
      acted: cohort.filter((r) => r.acted).length,
      reviewed: judged.length,
      useful: judged.filter((r) => r.useful).length,
    };
  });
  const mature = (date: Date, d: number) => Date.now() - date.getTime() >= 86400000 * d;
  const day = rows.filter((r) => !r.review && mature(r.first_seen, 1));
  const companies = (list: typeof rows) => new Set(list.map((r) => r.company_id).filter(Boolean)).size;
  const reviewed = rows.filter((r) => r.useful != null);
  const complete = ready.filter((r) => r.company_id && mature(r.first_seen, 30));
  const {
    rows: [money],
  } = await query(
    `select coalesce(sum(cost),0)::bigint spend,
 coalesce(sum(value_cents) filter(where kind='won' and decision='confirmed'),0)::bigint revenue,
 coalesce(sum(cost) filter(where kind='media'),0)::bigint media,
 (select coalesce(sum(cost_usd_micros),0) from ai_usage_logs where organization_id=$1 and client_id=$2 and created_at>=now()-interval '90 days') ai
 from commercial_events where organization_id=$1 and client_id=$2 and occurred_at>=now()-interval '90 days'`,
    args,
  );
  const finished = new Set(complete.map((r) => r.company_id));
  const queue = await todayQueue(org, client);
  const { rows: sample } = await query(
    `select t.id,t.subject,left(m.body_text,180) evidence,m.sent_at from threads t
 join lateral(select body_text,sent_at,direction from conversation_messages where thread_id=t.id order by sent_at desc limit 1)m on true
 where t.organization_id=$1 and t.client_id=$2 and t.id<>all($3::bigint[]) and t.status='open' and t.ai_category not in ('unsubscribe','bounce','not_interested') and m.direction='inbound' and m.sent_at>=now()-interval '90 days'
 and not exists(select 1 from recovery_cases where thread_id=t.id and first_seen>=m.sent_at)
 and not exists(select 1 from suppression_list where organization_id=$1 and (client_id=$2 or client_id is null) and lower(email)=lower(t.contact_email))
 order by md5(t.id::text||current_date::text) limit 5`,
    [...args, queue.map((i) => i.id)],
  );
  const { rows: stalled } = await query(
    `select t.id,t.subject,coalesce(l.company,t.contact_name,t.contact_email) name,e.occurred_at
 from threads t join lateral(select occurred_at,kind from commercial_events e where e.thread_id=t.id and e.decision='confirmed'
     and kind in ('proposal','qualified','positive','lost','won','scheduled') order by occurred_at desc,e.id desc limit 1)e on true
 left join leads l on l.id=t.lead_id and l.client_id=t.client_id
 where t.organization_id=$1 and t.client_id=$2 and t.status='open' and e.kind='proposal'
 and e.occurred_at between now()-interval '90 days' and now()-interval '7 days'
 and t.ai_category not in ('bounce','unsubscribe','not_interested','ooo') and coalesce(l.status,'active') in ('active','replied')
 and not exists(select 1 from conversation_messages m where m.thread_id=t.id and m.sent_at>e.occurred_at)
 and not exists(select 1 from commitments k where k.thread_id=t.id and k.status='open')
 and not exists(select 1 from commercial_events f where f.company_id=l.company_id and f.kind in ('won','lost') and f.decision='confirmed')
 and not exists(select 1 from suppression_list where organization_id=$1 and (client_id=$2 or client_id is null) and lower(email)=lower(t.contact_email))
 order by e.occurred_at limit 20`,
    args,
  );
  const { rows: sources } = await query(
    `select source,count(*)::int events,sum(cost)::bigint cost,
 count(*) filter(where kind='won')::int wins,count(*) filter(where kind='proposal')::int proposals,
 count(*) filter(where kind='qualified')::int meetings
 from commercial_events where organization_id=$1 and client_id=$2 and occurred_at>=now()-interval '90 days' and decision='confirmed' group by source order by cost desc`,
    args,
  );
  const { rows: origins } = await query(
    `with cohort as (
  select distinct on (k.company_id) k.company_id,k.first_seen,coalesce(r.source,k.source) origin from recovery_cases k
   left join radar_accounts r on r.company_id=k.company_id and r.captured_at<=k.first_seen
   where k.organization_id=$1 and k.client_id=$2 and k.first_seen between now()-interval '90 days' and now()-interval '30 days'
   and k.company_id is not null and not k.review order by k.company_id,k.first_seen,k.thread_id)
 select origin,count(*)::int companies,
 count(*) filter(where exists(select 1 from commercial_outcomes o where o.company_id=c.company_id and o.kind='qualified'
    and o.at_time between c.first_seen and c.first_seen+interval '30 days'))::int qualified,
 coalesce(sum((select sum(cost) from commercial_events e where e.company_id=c.company_id and e.decision='confirmed'
    and e.occurred_at between c.first_seen and c.first_seen+interval '30 days')),0) cost
 from cohort c group by origin order by companies desc`,
    args,
  );
  return {
    weeks,
    origins,
    total: rows.length,
    useful: reviewed.filter((r) => r.useful).length,
    reviewed: reviewed.length,
    acted: day.filter((r) => r.acted).length,
    elapsed: day.length,
    positive: positive.size,
    resumed: companies(ready.filter((r) => r.replied && mature(r.replied, 14))),
    qualified: companies(complete.filter((r) => r.qualified)),
    eligible: companies(complete),
    observing: companies(ready.filter((r) => !finished.has(r.company_id))),
    unlinked: rows.filter((r) => !r.company_id).length,
    money,
    stalled,
    sample,
    sources,
  };
}
