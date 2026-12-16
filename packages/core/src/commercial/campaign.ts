import { plan } from './model.js';
import { query } from '../db/pool.js';
import { isInsideSendWindow } from '../email/jitter.js';
export async function campaignStudy(org: string, client: string, campaign: string) {
  const args = [org, client, campaign];
  const {
    rows: [c],
  } = await query(
    `select c.*,p.assumptions,p.variant,p.started_at,p.ended_at,
   coalesce(p.control_body,(select body_template from campaign_steps where campaign_id=c.id and step_order=1)) original,
   (select count(distinct company_id)::int from commercial_outcomes where campaign_id=c.id and kind='qualified' and at_time>=p.created_at) qualified
   from campaigns c left join commercial_plans p on p.campaign_id=c.id
   where c.organization_id=$1 and c.client_id=$2 and c.id=$3`,
    args,
  );
  if (!c) return null;
  const { rows: boxes } = await query(
    `select m.id,m.mx_group,m.daily_limit,m.sent_today,m.last_sent_at,
   exists(select 1 from outreach_dispatches where mailbox_id=m.id and sent_at is null and uncertain_at is null) pending,
   (select count(*)::int from campaign_mailboxes cm2 join campaigns c2 on c2.id=cm2.campaign_id
    where cm2.mailbox_id=m.id and c2.id<>$3 and c2.status='active') shared
   from campaign_mailboxes cm join mailboxes m on m.id=cm.mailbox_id
   where m.organization_id=$1 and (m.client_id=$2 or m.client_id is null) and cm.campaign_id=$3 and m.status in ('ready','active')`,
    args,
  );
  const { rows: mx } = await query(
    `select mx_provider,count(*)::int n from outreach_eligible l
    where organization_id=$1 and client_id=$2 group by mx_provider`,
    [org, client],
  );
  const { rows: trial } = await query(
    `with deliveries as (
    select t.arm,t.company_id,min(d.sent_at) delivered from commercial_trials t join leads l on l.company_id=t.company_id
    join campaign_leads cl on cl.lead_id=l.id and cl.campaign_id=t.campaign_id
    join outreach_dispatches d on d.campaign_lead_id=cl.id and d.sent_at>=t.started_at and d.simulated=false and d.action_key like 'campaign:%:1'
    where t.organization_id=$1 and t.client_id=$2 and t.campaign_id=$3 group by 1,2)
    select arm,count(*)::int delivered,count(*) filter(where delivered<=now()-interval '30 days')::int complete,
    count(*) filter(where delivered<=now()-interval '30 days' and exists(select 1 from commercial_outcomes o where o.campaign_id=$3 and o.company_id=d.company_id and o.kind='qualified'
     and o.at_time between delivered and delivered+interval '30 days'))::int qualified from deliveries d group by arm`,
    args,
  );
  const {
    rows: [used],
  } = await query(
    `select count(*)::int n from outreach_dispatches d join campaign_leads cl on cl.id=d.campaign_lead_id
   where cl.campaign_id=$1 and d.action_key like 'campaign:%:1' and (d.created_at at time zone $2)::date=(now() at time zone $2)::date`,
    [campaign, c.timezone],
  );
  const now = new Date();
  const inside = isInsideSendWindow(now, {
    minDelayMinutes: c.min_delay_minutes,
    maxDelayMinutes: c.max_delay_minutes,
    timezone: c.timezone,
    sendDays: c.send_days,
    sendWindowStart: c.send_window_start,
    sendWindowEnd: c.send_window_end,
  });
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: c.timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(now);
  const minutes = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
  const remaining = minutes(c.send_window_end) - minutes(time);
  let available = 0,
    perDay = 0;
  for (const b of boxes) {
    if (b.pending) continue;
    const wait = Math.max(0, c.min_delay_minutes - (now.getTime() - Number(b.last_sent_at)) / 60000);
    const window = Math.max(0, Math.floor((remaining - wait) / c.max_delay_minutes) + 1);
    if (inside)
      available += Math.max(
        0,
        Math.floor(Math.min(window, b.daily_limit - b.sent_today) / (b.shared + 1)),
      );
    perDay += Math.floor(
      Math.min(
        b.daily_limit,
        Math.max(0, minutes(c.send_window_end) - minutes(c.send_window_start)) / c.max_delay_minutes,
      ) /
        (b.shared + 1),
    );
  }
  return {
    forecast: c.assumptions ? plan(c.assumptions) : null,
    campaign: c,
    trial,
    mx,
    ready: boxes.length,
    perDay,
    available: c.status === 'active' ? available : 0,
    newLeads: c.status === 'active' ? Math.min(available, Math.max(0, c.daily_max_leads - used.n)) : 0,
    inside,
  };
}
