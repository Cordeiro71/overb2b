alter table commercial_profiles add column calendar_key text, add column calendar_vendor text;
alter table recovery_cases add column draft text, add column draft_state text, add column draft_at timestamptz;
create index commercial_saturation on outreach_dispatches(lead_id,sent_at desc);
create table commercial_bookings(
 organization_id bigint not null,client_id bigint not null, thread_id bigint not null,
 booking_id text not null, starts_at timestamptz not null,cancelled boolean not null,
 updated_at timestamptz not null, primary key(client_id,booking_id),
 foreign key(organization_id,client_id,thread_id) references threads(organization_id,client_id,id) on delete cascade
);
-- Observed human replies are separate from simulation and prospecting hypotheses.
create view commercial_outcomes as
select t.organization_id,t.client_id,t.id thread_id,l.company_id,t.campaign_id,a.action kind,a.created_at at_time
from recovery_actions a join threads t on t.id=a.thread_id left join leads l on l.id=t.lead_id and l.client_id=t.client_id
where a.action='reply'
union all
select t.organization_id,t.client_id,t.id,l.company_id,t.campaign_id,'qualified',(a.details->>'at')::timestamptz
from recovery_actions a join threads t on t.id=a.thread_id left join leads l on l.id=t.lead_id and l.client_id=t.client_id
where a.action='meeting' and a.details->>'outcome'='qualified'
union all
select organization_id,client_id,thread_id,company_id,campaign_id,kind,occurred_at
from commercial_events where decision='confirmed' and kind in ('won','lost','proposal','qualified','positive');
