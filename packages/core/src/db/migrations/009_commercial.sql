-- One pilot per client. Costs in BRL cents stay separate from USD micros in ai_usage_logs.
create table commercial_profiles (
 organization_id bigint not null,client_id bigint primary key,offer text not null,
 owner_id bigint not null, role_target text not null, agenda text, purpose text not null,
 budget integer not null check (budget>=0),cooldown integer not null check(cooldown between 1 and 90),
 weekly_cap integer not null check(weekly_cap between 1 and 10), auto_prepare boolean not null default false,
 updated_at timestamptz not null default now(),
 foreign key(organization_id,client_id) references clients(organization_id,id) on delete cascade,
 foreign key(organization_id,owner_id) references users(organization_id,id)
);
create unique index commercial_campaign_scope on campaigns(organization_id,client_id,id);

create table radar_accounts (
 organization_id bigint not null,client_id bigint not null,company_id bigint primary key,
 segment text not null,region text not null,size_band text not null,source text not null,source_version text not null,
 established date, captured_at timestamptz not null default now(), lead_id bigint,
 proof text,legal_basis text,valid_until timestamptz, approved_by bigint,offer text,
 site text, keyword text, digest text, checked_at timestamptz, check_error text,
 next_check timestamptz, watch_by bigint,
 foreign key(organization_id,client_id,company_id) references companies(organization_id,client_id,id) on delete cascade,
 foreign key(organization_id,client_id,lead_id) references leads(organization_id,client_id,id),
 foreign key(organization_id,approved_by) references users(organization_id,id),
 foreign key(organization_id,watch_by) references users(organization_id,id)
);
create index radar_accounts_scope on radar_accounts(organization_id,client_id);
create index radar_accounts_next on radar_accounts(next_check) where next_check is not null;

create table commercial_events (
 id bigint generated always as identity primary key,
 organization_id bigint not null,client_id bigint not null,company_id bigint,thread_id bigint,actor_id bigint,
 source text not null,external_id text not null, kind text not null,
 evidence text not null,occurred_at timestamptz not null,recorded_at timestamptz not null default now(),
 version text not null default 'pilot-1',offer text not null,cost integer not null default 0 check(cost>=0),
 value_cents bigint not null default 0 check(value_cents>=0),campaign_id bigint,
 decision text check(decision in ('confirmed','dismissed','review')),reviewer bigint,
 foreign key(organization_id,client_id) references clients(organization_id,id) on delete cascade,
 foreign key(organization_id,client_id,company_id) references companies(organization_id,client_id,id) on delete cascade,
 foreign key(organization_id,client_id,thread_id) references threads(organization_id,client_id,id) on delete cascade,
 foreign key(organization_id,client_id,campaign_id) references campaigns(organization_id,client_id,id) on delete cascade,
 foreign key(organization_id,actor_id) references users(organization_id,id),
 foreign key(organization_id,reviewer) references users(organization_id,id),
 unique(client_id,source,external_id)
);
create index commercial_company_event on commercial_events(client_id,company_id,occurred_at desc);
create index commercial_thread_event on commercial_events(thread_id,occurred_at desc);
create table recovery_cases (
 organization_id bigint not null,client_id bigint not null,thread_id bigint not null,company_id bigint,
 item_key text not null,reason text not null,source text not null,owner_id bigint,offer text not null,
 first_seen timestamptz not null default now(),review boolean not null, useful boolean, reviewed_by bigint,
 reviewed_at timestamptz, rule_version text not null default 'pilot-1',
 primary key(thread_id,item_key),
 foreign key(organization_id,client_id,thread_id) references threads(organization_id,client_id,id) on delete cascade,
 foreign key(organization_id,client_id,company_id) references companies(organization_id,client_id,id),
 foreign key(organization_id,reviewed_by) references users(organization_id,id)
);
create index recovery_cohort on recovery_cases(organization_id,client_id,first_seen);
create table commercial_plans(
 organization_id bigint not null,client_id bigint not null,campaign_id bigint primary key,
 assumptions jsonb not null, created_at timestamptz not null default now(),
 variant text,started_at timestamptz,ended_at timestamptz,
 foreign key(organization_id,client_id,campaign_id) references campaigns(organization_id,client_id,id) on delete cascade
);
create table commercial_trials (
 organization_id bigint not null,client_id bigint not null,campaign_id bigint not null references commercial_plans(campaign_id) on delete cascade,
 company_id bigint not null, arm text not null check(arm in ('A','B')),started_at timestamptz not null default now(),
 primary key(campaign_id,company_id),
 foreign key(organization_id,client_id,campaign_id) references campaigns(organization_id,client_id,id) on delete cascade,
 foreign key(organization_id,client_id,company_id) references companies(organization_id,client_id,id) on delete cascade
);

-- Additional gates shared by campaigns and automation flows. Never infer authority from MX or CNPJ.
alter view outreach_eligible rename to outreach_before_radar;
create view outreach_eligible as
select l.* from outreach_before_radar l
left join radar_accounts r on r.company_id=l.company_id and r.client_id=l.client_id
left join commercial_profiles p on p.client_id=l.client_id
where (r.company_id is null or
  (r.lead_id=l.id and r.valid_until>now() and r.approved_by is not null and r.offer=p.offer
   and exists(select 1 from users u where u.id=p.owner_id and u.is_active)))
and not exists(select 1 from commercial_events e where e.client_id=l.client_id and e.company_id=l.company_id
   and e.kind='won' and e.decision='confirmed');

create table commercial_connections (
 id bigint generated always as identity primary key,owner_id text not null,provider text not null,
 tenant_id text not null,origin text not null,sub text not null,sealed text not null,
 unique(owner_id,provider,tenant_id)
);
create table commercial_attempts (
 owner_id text not null,provider text not null,state_hash text primary key,browser_hash text not null,
 expires_at bigint not null,payload text not null,source_ref text not null,claimed boolean not null default false,choice text,
 unique(owner_id,provider)
);
