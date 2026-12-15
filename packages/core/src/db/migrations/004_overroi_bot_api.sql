-- ============================================================
-- OverB2B Migration 004 — OverRoi Ecosystem Bot API (/overroi/v1)
-- Persisted 24h idempotency, atomic single-use apr/jti replay guard,
-- and local bot audit trail.
-- ============================================================

create table if not exists bot_idempotency_keys (
  bot_sub text not null,
  organization_id bigint not null references organizations(id) on delete cascade,
  tool text not null,
  idempotency_key text not null,
  args_hash text not null,
  status text not null check (status in ('in_progress', 'completed')),
  status_code integer,
  response_body text,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (bot_sub, organization_id, tool, idempotency_key)
);

create index if not exists idx_bot_idempotency_expires
  on bot_idempotency_keys (expires_at);

create table if not exists bot_single_use_tokens (
  namespace text not null,
  token_id text not null,
  expires_at timestamptz not null,
  consumed_at timestamptz not null default now(),
  primary key (namespace, token_id)
);

create index if not exists idx_bot_single_use_expires
  on bot_single_use_tokens (expires_at);

create table if not exists bot_audit_logs (
  id uuid primary key default gen_random_uuid(),
  organization_id bigint not null references organizations(id) on delete cascade,
  client_id bigint references clients(id) on delete set null,
  bot_sub text not null,
  bot_name text not null,
  actor_sub text not null,
  client_sub text,
  tool text not null,
  risk text not null,
  outcome text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_bot_audit_org_created
  on bot_audit_logs (organization_id, created_at desc);
