-- Dispatches before this migration have unknown delivery mode and cannot enter a trial.
alter table outreach_dispatches add column simulated boolean;
create index commercial_by_company on commercial_events(company_id,kind,occurred_at desc) where decision='confirmed';
create index commercial_pending on recovery_cases(client_id,thread_id,item_key) where draft_state is null or draft_state='working';
create index commercial_outcome_time on commercial_events(client_id,occurred_at desc);
create index commercial_thread_lead on threads(lead_id) where lead_id is not null;
alter table radar_accounts add column approved_email text, add column approved_role text;
create or replace view outreach_eligible as
select l.* from outreach_before_radar l
left join radar_accounts r on r.company_id=l.company_id and r.client_id=l.client_id
left join commercial_profiles p on p.client_id=l.client_id
where (r.company_id is null or
  (r.lead_id=l.id and r.valid_until>now() and r.approved_by is not null and r.offer=p.offer
   and r.approved_email=l.email and r.approved_role=l.role_title
   and exists(select 1 from users u where u.id=p.owner_id and u.is_active)
   and exists(select 1 from users u where u.id=r.approved_by and u.is_active and u.role in ('admin','owner'))))
and not exists(select 1 from commercial_events e where e.client_id=l.client_id and e.company_id=l.company_id
   and e.kind in ('won','lost') and e.decision='confirmed');
alter table commercial_plans add column control_body text;
