-- OverB2B Migration 002: Visual Prospecting Sequences & Automations (Overmail-inspired)
-- Graph-based automation engine with per-node telemetry, A/B splits, MX/AI conditions, and durable SKIP LOCKED runs.

create table if not exists automations (
  id bigint generated always as identity primary key,
  organization_id bigint not null references organizations(id) on delete cascade,
  client_id bigint not null references clients(id) on delete cascade,
  name text not null,
  description text not null default '',
  status text not null default 'draft'
    check (status in ('draft', 'active', 'paused', 'archived')),
  version integer not null default 1,
  trigger_kind text not null default 'lead_imported',
  definition jsonb not null,
  mx_routing_enabled boolean not null default true,
  plain_text_only boolean not null default true,
  stop_on_reply boolean not null default true,
  stop_on_domain_reply boolean not null default true,
  min_delay_minutes integer not null default 4 check (min_delay_minutes >= 1),
  max_delay_minutes integer not null default 13 check (max_delay_minutes >= min_delay_minutes),
  send_window_start text not null default '08:30',
  send_window_end text not null default '18:00',
  timezone text not null default 'America/Sao_Paulo',
  send_days integer[] not null default '{1,2,3,4,5}',
  entered_count integer not null default 0,
  completed_count integer not null default 0,
  goal_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists automations_organization_id_idx on automations (organization_id, updated_at desc);
create index if not exists automations_client_id_idx on automations (client_id);
create index if not exists automations_active_idx on automations (organization_id) where status = 'active';

create table if not exists automation_mailboxes (
  automation_id bigint not null references automations(id) on delete cascade,
  mailbox_id bigint not null references mailboxes(id) on delete cascade,
  primary key (automation_id, mailbox_id)
);

create index if not exists automation_mailboxes_mailbox_id_idx on automation_mailboxes (mailbox_id);

create table if not exists automation_runs (
  id bigint generated always as identity primary key,
  automation_id bigint not null references automations(id) on delete cascade,
  organization_id bigint not null references organizations(id) on delete cascade,
  client_id bigint not null references clients(id) on delete cascade,
  lead_id bigint not null references leads(id) on delete cascade,
  assigned_mailbox_id bigint references mailboxes(id) on delete set null,
  status text not null default 'active'
    check (status in ('active', 'waiting', 'completed', 'exited', 'failed')),
  outcome text not null default 'none'
    check (outcome in ('none', 'end', 'goal', 'replied', 'bounced', 'unsubscribed', 'cancelled')),
  exit_reason text,
  current_node_id text,
  waiting_for_reply boolean not null default false,
  wait_until timestamptz,
  next_run_at timestamptz not null default now(),
  thread_root_message_id text,
  last_message_id text,
  references_chain text[] not null default '{}',
  context jsonb not null default '{}'::jsonb,
  locked_at timestamptz,
  locked_by text,
  last_error text,
  entered_at timestamptz not null default now(),
  finished_at timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists automation_runs_automation_id_idx on automation_runs (automation_id, entered_at desc);
create index if not exists automation_runs_organization_id_idx on automation_runs (organization_id);
create index if not exists automation_runs_client_id_idx on automation_runs (client_id);
create index if not exists automation_runs_lead_id_idx on automation_runs (lead_id);
create index if not exists automation_runs_assigned_mailbox_idx on automation_runs (assigned_mailbox_id);
create index if not exists automation_runs_due_idx on automation_runs (next_run_at)
  where status in ('active', 'waiting');
create index if not exists automation_runs_waiting_reply_idx on automation_runs (lead_id)
  where status in ('active', 'waiting');

create table if not exists automation_step_logs (
  id bigint generated always as identity primary key,
  automation_id bigint not null references automations(id) on delete cascade,
  run_id bigint not null references automation_runs(id) on delete cascade,
  node_id text not null,
  node_type text not null,
  status text not null default 'completed'
    check (status in ('entered', 'completed', 'skipped', 'failed')),
  handle_taken text,
  detail text,
  created_at timestamptz not null default now()
);

create index if not exists automation_step_logs_automation_node_idx
  on automation_step_logs (automation_id, node_id, status, handle_taken);
create index if not exists automation_step_logs_run_id_idx on automation_step_logs (run_id, created_at asc);
