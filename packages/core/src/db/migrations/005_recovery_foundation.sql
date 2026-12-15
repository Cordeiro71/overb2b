-- References include the agency and client, even when the surrogate ID is globally unique.
create unique index clients_scope_key on clients (organization_id, id);
create unique index users_scope_key on users (organization_id, id);
create unique index leads_scope_key on leads (organization_id, client_id, id);
create unique index threads_scope_key on threads (organization_id, client_id, id);
alter table leads add constraint leads_client_scope foreign key (organization_id, client_id)
  references clients (organization_id, id) on delete cascade not valid;

create table companies (
  id bigint generated always as identity primary key,
  organization_id bigint not null,
  client_id bigint not null,
  name text not null check (btrim(name) <> ''),
  cnpj_root text check (cnpj_root ~ '^[0-9A-Z]{8}$'),
  domain text, -- evidence only, never an identity key
  outreach_paused_at timestamptz,
  created_at timestamptz not null default now(),
  unique (organization_id, client_id, id),
  unique (organization_id, client_id, cnpj_root),
  foreign key (organization_id, client_id) references clients (organization_id, id) on delete cascade
);
alter table leads add column company_id bigint, add column imported_at timestamptz,
  add constraint leads_company_scope foreign key (organization_id, client_id, company_id)
    references companies (organization_id, client_id, id);
create index leads_company_idx on leads (company_id) where company_id is not null;
alter table threads add column owner_id bigint,
  add constraint threads_owner_scope foreign key (organization_id, owner_id)
    references users (organization_id, id),
  add constraint threads_lead_scope foreign key (organization_id, client_id, lead_id)
    references leads (organization_id, client_id, id) not valid;
create index threads_owner_idx on threads (organization_id, client_id, owner_id);

create table commitments (
  id bigint generated always as identity primary key,
  organization_id bigint not null,
  client_id bigint not null,
  thread_id bigint not null,
  owner_id bigint not null,
  action text not null check (length(btrim(action)) between 1 and 240),
  due_at timestamptz not null,
  timezone text not null,
  source text not null check (source in ('manual','imap','csv')),
  source_key text not null,
  evidence text,
  status text not null default 'open' check (status in ('open','done','cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, client_id, thread_id, source, source_key),
  foreign key (organization_id, client_id) references clients (organization_id, id) on delete cascade,
  foreign key (organization_id, client_id, thread_id) references threads (organization_id, client_id, id) on delete cascade,
  foreign key (organization_id, owner_id) references users (organization_id, id)
);
create index commitments_due_idx on commitments (organization_id, client_id, owner_id, due_at)
  where status = 'open';

-- Only retain the source coordinates of ambiguous events. Never store unassigned message bodies.
create table inbox_receipts (
  mailbox_id bigint not null references mailboxes(id) on delete cascade,
  source_key text not null,
  provider_uid bigint not null,
  uid_validity text not null,
  outcome text not null check (outcome in ('applied','review','ignored')),
  created_at timestamptz not null default now(),
  primary key (mailbox_id, source_key),
  unique (mailbox_id, uid_validity, provider_uid)
);

-- DNS alone does not validate a recipient. Preserve provider and timestamp for diagnosis.
update leads set validation_status='pending'
 where validation_status='valid' and coalesce(validation_provider,'') not in ('millionverifier','reoon');

create view outreach_eligible as
  select l.* from leads l
  join clients c on c.organization_id=l.organization_id and c.id=l.client_id and c.status='active'
  left join companies co on co.id=l.company_id
  where l.status='active' and l.validation_status='valid'
    and l.validation_provider in ('millionverifier','reoon')
    and co.outreach_paused_at is null
    and not exists (
      select 1 from suppression_list s where s.organization_id=l.organization_id
        and (s.client_id is null or s.client_id=l.client_id) and lower(s.email)=lower(l.email)
    );

-- Durable claim before SMTP. Uncertain deliveries must be reconciled, never blindly retried.
create table outreach_dispatches (
  action_key text primary key,
  lead_id bigint not null references leads(id) on delete cascade,
  mailbox_id bigint not null references mailboxes(id) on delete cascade,
  campaign_lead_id bigint references campaign_leads(id) on delete cascade,
  run_id bigint references automation_runs(id) on delete cascade,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  check (num_nonnulls(campaign_lead_id,run_id)=1)
);
create index outreach_dispatches_lead_idx on outreach_dispatches (lead_id);
create unique index outreach_one_pending_mailbox on outreach_dispatches (mailbox_id) where sent_at is null;
