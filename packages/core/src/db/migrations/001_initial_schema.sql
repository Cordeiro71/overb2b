-- OverB2B Initial PostgreSQL Schema
-- Follows Postgres best practices: bigint identity PKs, text + check constraints,
-- timestamptz everywhere, indexes on all FKs, and partial indexes for worker SKIP LOCKED queues.

create table if not exists schema_migrations (
  version text primary key,
  applied_at timestamptz not null default now()
);

-- 1. Organizations (SaaS Tenant / Agency Root)
create table if not exists organizations (
  id bigint generated always as identity primary key,
  name text not null,
  slug text not null unique,
  plan text not null default 'agency_starter'
    check (plan in ('agency_starter', 'saas_growth', 'saas_scale', 'enterprise')),
  settings_enc text, -- AES-256-GCM encrypted JSON for API keys (Gemini, Zapmail, Maildoso, MillionVerifier, Reoon, Instantly)
  warmup_strategy text not null default 'hybrid'
    check (warmup_strategy in ('native_pool', 'hybrid', 'external_only')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. Users (Multi-tenant Auth)
create table if not exists users (
  id bigint generated always as identity primary key,
  organization_id bigint not null references organizations(id) on delete cascade,
  email text not null,
  name text not null,
  password_hash text not null,
  role text not null default 'owner'
    check (role in ('owner', 'admin', 'member')),
  is_active boolean not null default true,
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists users_email_lower_uidx on users (lower(email));
create index if not exists users_organization_id_idx on users (organization_id);

-- 3. Clients (Agency clients / isolated sub-workspaces at $0 marginal cost)
create table if not exists clients (
  id bigint generated always as identity primary key,
  organization_id bigint not null references organizations(id) on delete cascade,
  name text not null,
  company_domain text,
  industry text,
  icp_profile text not null default 'mixed'
    check (icp_profile in ('google', 'microsoft', 'brazil_smb', 'mixed')),
  alert_webhook_url text, -- Slack / Discord / WhatsApp webhook for hot replies
  notes text,
  status text not null default 'active'
    check (status in ('active', 'paused', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists clients_organization_id_idx on clients (organization_id);
create index if not exists clients_org_status_idx on clients (organization_id, status);

-- 4. Mailboxes (Sending & Warmup accounts)
create table if not exists mailboxes (
  id bigint generated always as identity primary key,
  organization_id bigint not null references organizations(id) on delete cascade,
  client_id bigint references clients(id) on delete set null,
  email text not null,
  domain text not null,
  display_name text not null,
  provider text not null default 'smtp'
    check (provider in ('google', 'microsoft', 'maildoso', 'zapmail', 'smtp')),
  mx_group text not null default 'other'
    check (mx_group in ('google', 'microsoft', 'other')),
  credentials_enc text not null, -- AES-256-GCM JSON: { smtpHost, smtpPort, smtpSecure, imapHost, imapPort, imapSecure, username, password }
  daily_limit integer not null default 25 check (daily_limit >= 1 and daily_limit <= 500),
  sent_today integer not null default 0 check (sent_today >= 0),
  sent_total bigint not null default 0 check (sent_total >= 0),
  bounced_total bigint not null default 0 check (bounced_total >= 0),
  bounce_rate numeric(5,2) not null default 0.00,
  status text not null default 'warming'
    check (status in ('warming', 'ready', 'active', 'paused_bounce', 'error', 'disabled')),
  warmup_enabled boolean not null default true,
  warmup_mode text not null default 'native'
    check (warmup_mode in ('native', 'external', 'off')),
  warmup_started_at timestamptz not null default now(),
  warmup_daily_target integer not null default 20 check (warmup_daily_target >= 0 and warmup_daily_target <= 100),
  warmup_ramp_per_day integer not null default 2 check (warmup_ramp_per_day >= 1 and warmup_ramp_per_day <= 20),
  warmup_sent_today integer not null default 0,
  warmup_score numeric(5,2) not null default 100.00,
  is_seed_pool boolean not null default false,
  dns_health jsonb not null default '{}'::jsonb,
  dns_score integer not null default 0,
  dns_checked_at timestamptz,
  last_sent_at timestamptz,
  last_synced_at timestamptz,
  last_imap_uid bigint not null default 0,
  last_error text,
  external_provider_ref text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists mailboxes_org_email_uidx on mailboxes (organization_id, lower(email));
create index if not exists mailboxes_organization_id_idx on mailboxes (organization_id);
create index if not exists mailboxes_client_id_idx on mailboxes (client_id);
create index if not exists mailboxes_active_mx_idx on mailboxes (organization_id, client_id, mx_group)
  where status in ('ready', 'active');
create index if not exists mailboxes_warmup_active_idx on mailboxes (organization_id, warmup_mode)
  where warmup_enabled = true and status not in ('error', 'disabled');

-- 5. Leads (Unlimited local storage with MX classification & validation)
create table if not exists leads (
  id bigint generated always as identity primary key,
  organization_id bigint not null references organizations(id) on delete cascade,
  client_id bigint not null references clients(id) on delete cascade,
  email text not null,
  first_name text,
  last_name text,
  company text,
  role_title text,
  website text,
  phone text,
  custom_vars jsonb not null default '{}'::jsonb,
  mx_host text,
  mx_provider text not null default 'unknown'
    check (mx_provider in ('google', 'microsoft', 'zoho', 'other', 'unknown')),
  validation_status text not null default 'pending'
    check (validation_status in ('pending', 'valid', 'catch_all', 'invalid', 'risky')),
  validation_provider text,
  validated_at timestamptz,
  status text not null default 'active'
    check (status in ('active', 'replied', 'bounced', 'unsubscribed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists leads_org_client_email_uidx on leads (organization_id, client_id, lower(email));
create index if not exists leads_organization_id_idx on leads (organization_id);
create index if not exists leads_client_id_idx on leads (client_id);
create index if not exists leads_client_mx_valid_idx on leads (client_id, mx_provider, validation_status)
  where status = 'active';

-- 6. Suppression List (Global & Per-Client Opt-outs and Hard Bounces)
create table if not exists suppression_list (
  id bigint generated always as identity primary key,
  organization_id bigint not null references organizations(id) on delete cascade,
  client_id bigint references clients(id) on delete cascade,
  email text not null,
  domain text not null,
  reason text not null default 'unsubscribe'
    check (reason in ('unsubscribe', 'hard_bounce', 'complaint', 'manual')),
  created_at timestamptz not null default now()
);

create unique index if not exists suppression_org_client_email_uidx
  on suppression_list (organization_id, coalesce(client_id, 0), lower(email));
create index if not exists suppression_organization_id_idx on suppression_list (organization_id);
create index if not exists suppression_client_id_idx on suppression_list (client_id);

-- 7. Campaigns
create table if not exists campaigns (
  id bigint generated always as identity primary key,
  organization_id bigint not null references organizations(id) on delete cascade,
  client_id bigint not null references clients(id) on delete cascade,
  name text not null,
  status text not null default 'draft'
    check (status in ('draft', 'active', 'paused', 'completed')),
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
  daily_max_leads integer not null default 100 check (daily_max_leads >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists campaigns_organization_id_idx on campaigns (organization_id);
create index if not exists campaigns_client_id_idx on campaigns (client_id);
create index if not exists campaigns_active_idx on campaigns (organization_id) where status = 'active';

-- 8. Campaign Steps (Multi-step sequence with Spintax & {{variables}})
create table if not exists campaign_steps (
  id bigint generated always as identity primary key,
  campaign_id bigint not null references campaigns(id) on delete cascade,
  step_order integer not null check (step_order >= 1),
  delay_days integer not null default 0 check (delay_days >= 0),
  subject_template text not null,
  body_template text not null,
  is_reply_in_thread boolean not null default true,
  created_at timestamptz not null default now()
);

create unique index if not exists campaign_steps_campaign_order_uidx on campaign_steps (campaign_id, step_order);
create index if not exists campaign_steps_campaign_id_idx on campaign_steps (campaign_id);

-- 9. Campaign Mailboxes (Rotation pool per campaign)
create table if not exists campaign_mailboxes (
  campaign_id bigint not null references campaigns(id) on delete cascade,
  mailbox_id bigint not null references mailboxes(id) on delete cascade,
  primary key (campaign_id, mailbox_id)
);

create index if not exists campaign_mailboxes_mailbox_id_idx on campaign_mailboxes (mailbox_id);

-- 10. Campaign Leads (Durable Queue for Worker FOR UPDATE SKIP LOCKED)
create table if not exists campaign_leads (
  id bigint generated always as identity primary key,
  campaign_id bigint not null references campaigns(id) on delete cascade,
  lead_id bigint not null references leads(id) on delete cascade,
  assigned_mailbox_id bigint references mailboxes(id) on delete set null,
  current_step integer not null default 1,
  status text not null default 'queued'
    check (status in ('queued', 'in_progress', 'completed', 'replied', 'bounced', 'unsubscribed', 'paused')),
  next_send_at timestamptz not null default now(),
  last_sent_at timestamptz,
  thread_root_message_id text,
  last_message_id text,
  references_chain text[] not null default '{}',
  locked_at timestamptz,
  locked_by text,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists campaign_leads_campaign_lead_uidx on campaign_leads (campaign_id, lead_id);
create index if not exists campaign_leads_campaign_id_idx on campaign_leads (campaign_id);
create index if not exists campaign_leads_lead_id_idx on campaign_leads (lead_id);
create index if not exists campaign_leads_assigned_mailbox_idx on campaign_leads (assigned_mailbox_id);
create index if not exists campaign_leads_due_queue_idx on campaign_leads (next_send_at)
  where status in ('queued', 'in_progress');

-- 11. Unibox Threads
create table if not exists threads (
  id bigint generated always as identity primary key,
  organization_id bigint not null references organizations(id) on delete cascade,
  client_id bigint references clients(id) on delete set null,
  mailbox_id bigint not null references mailboxes(id) on delete cascade,
  lead_id bigint references leads(id) on delete set null,
  campaign_id bigint references campaigns(id) on delete set null,
  contact_email text not null,
  contact_name text,
  subject text not null,
  root_message_id text,
  last_message_id text,
  references_chain text[] not null default '{}',
  ai_category text not null default 'unclassified'
    check (ai_category in ('interested', 'info_requested', 'ooo', 'not_interested', 'unsubscribe', 'bounce', 'unclassified')),
  ai_confidence numeric(4,3),
  ai_summary text,
  ai_suggested_reply text,
  is_unread boolean not null default true,
  status text not null default 'open'
    check (status in ('open', 'archived', 'snoozed')),
  last_message_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists threads_organization_id_idx on threads (organization_id, last_message_at desc);
create index if not exists threads_client_id_idx on threads (client_id);
create index if not exists threads_mailbox_id_idx on threads (mailbox_id);
create index if not exists threads_lead_id_idx on threads (lead_id);
create index if not exists threads_campaign_id_idx on threads (campaign_id);
create index if not exists threads_root_message_id_idx on threads (root_message_id);
create index if not exists threads_unread_idx on threads (organization_id, ai_category) where is_unread = true;

-- 12. Messages (Outbound + Inbound full thread history)
create table if not exists messages (
  id bigint generated always as identity primary key,
  thread_id bigint not null references threads(id) on delete cascade,
  organization_id bigint not null references organizations(id) on delete cascade,
  mailbox_id bigint not null references mailboxes(id) on delete cascade,
  direction text not null check (direction in ('outbound', 'inbound')),
  from_email text not null,
  to_email text not null,
  subject text not null,
  body_text text not null,
  message_id text,
  in_reply_to text,
  provider_uid bigint,
  is_bounce boolean not null default false,
  is_warmup boolean not null default false,
  sent_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists messages_thread_id_idx on messages (thread_id, sent_at asc);
create index if not exists messages_organization_id_idx on messages (organization_id);
create index if not exists messages_mailbox_id_idx on messages (mailbox_id);
create unique index if not exists messages_mailbox_message_id_uidx
  on messages (mailbox_id, message_id) where message_id is not null;

-- 13. Warmup Logs (Built-in Peer Pool Telemetry)
create table if not exists warmup_logs (
  id bigint generated always as identity primary key,
  organization_id bigint not null references organizations(id) on delete cascade,
  from_mailbox_id bigint not null references mailboxes(id) on delete cascade,
  to_mailbox_id bigint not null references mailboxes(id) on delete cascade,
  subject text not null,
  message_id text,
  status text not null default 'sent'
    check (status in ('sent', 'replied', 'rescued_from_spam', 'failed')),
  error_message text,
  created_at timestamptz not null default now()
);

create index if not exists warmup_logs_org_created_idx on warmup_logs (organization_id, created_at desc);
create index if not exists warmup_logs_from_mailbox_idx on warmup_logs (from_mailbox_id);
create index if not exists warmup_logs_to_mailbox_idx on warmup_logs (to_mailbox_id);

-- 14. Daily Stats (Fast Dashboard Aggregation)
create table if not exists daily_stats (
  id bigint generated always as identity primary key,
  organization_id bigint not null references organizations(id) on delete cascade,
  client_id bigint references clients(id) on delete set null,
  mailbox_id bigint not null references mailboxes(id) on delete cascade,
  stat_date date not null default current_date,
  emails_sent integer not null default 0,
  warmup_sent integer not null default 0,
  replies_received integer not null default 0,
  interested_replies integer not null default 0,
  bounces integer not null default 0
);

create unique index if not exists daily_stats_mailbox_date_uidx on daily_stats (mailbox_id, stat_date);
create index if not exists daily_stats_org_date_idx on daily_stats (organization_id, stat_date desc);
create index if not exists daily_stats_client_date_idx on daily_stats (client_id, stat_date desc);
