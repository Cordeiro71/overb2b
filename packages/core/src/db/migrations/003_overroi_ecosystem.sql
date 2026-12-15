-- OverB2B Migration 003: OverRoi Ecosystem Native Integration
-- Adds OverRoi ID OIDC sub linking, payer_sub for Teams/Agency billing,
-- back-channel logout jti replay guard, and AI usage ledger (Cofre + chargeAi).

alter table users
  add column if not exists overroi_sub text,
  add column if not exists overroi_issuer text,
  add column if not exists session_version integer not null default 1;

create unique index if not exists users_overroi_sub_uidx
  on users (overroi_sub) where overroi_sub is not null;

alter table organizations
  add column if not exists owner_overroi_sub text,
  add column if not exists overroi_account_status text;

create index if not exists organizations_owner_sub_idx
  on organizations (owner_overroi_sub) where owner_overroi_sub is not null;

alter table clients
  add column if not exists payer_overroi_sub text;

create index if not exists clients_payer_sub_idx
  on clients (payer_overroi_sub) where payer_overroi_sub is not null;

-- Back-channel logout one-time JTI replay guard (PLUGAR-NOVO-PROJETO.md checklist)
create table if not exists overroi_logout_jtis (
  jti text primary key,
  sub text not null,
  created_at timestamptz not null default now()
);

create index if not exists overroi_logout_jtis_created_idx on overroi_logout_jtis (created_at);

-- AI Routing & Cost Ledger (never stores API keys or prompts secrets)
create table if not exists ai_usage_logs (
  id bigint generated always as identity primary key,
  organization_id bigint not null references organizations(id) on delete cascade,
  client_id bigint references clients(id) on delete set null,
  payer_sub text,
  actor_sub text,
  source text not null check (source in ('overroi_vault', 'env_fallback', 'heuristic')),
  provider text not null,
  model text not null,
  kind text not null check (kind in ('triage', 'draft', 'copywriter')),
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cost_usd_micros integer not null default 0,
  charged_credits integer not null default 0,
  idempotency_key text not null,
  created_at timestamptz not null default now()
);

create unique index if not exists ai_usage_logs_idempotency_uidx on ai_usage_logs (idempotency_key);
create index if not exists ai_usage_logs_org_created_idx on ai_usage_logs (organization_id, created_at desc);
create index if not exists ai_usage_logs_client_id_idx on ai_usage_logs (client_id);
