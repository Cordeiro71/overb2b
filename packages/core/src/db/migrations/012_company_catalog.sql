-- One bounded counter per actor. Public records never enter the audit trail.
create table company_catalog_usage (
  organization_id bigint not null references organizations(id) on delete cascade,
  actor text not null,
  action text not null check (action in ('read','export')),
  since_at timestamptz not null default now(),
  requests integer not null default 1,
  primary key (organization_id,actor,action)
);
create table company_catalog_exports (
  id bigint generated always as identity primary key,
  organization_id bigint not null references organizations(id) on delete cascade,
  user_id bigint references users(id) on delete set null,
  filters jsonb not null,
  created_at timestamptz not null default now()
);
