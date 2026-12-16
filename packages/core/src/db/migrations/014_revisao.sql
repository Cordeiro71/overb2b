-- Revisão completa: reservas que não travam a caixa, contadores diários, histórico preservado, equipe e acesso.

-- 1. Caixas. Remover arquiva e preserva as conversas. Contadores têm data própria (dia comercial de Brasília).
alter table mailboxes
  add column archived_at timestamptz,
  add column counters_date date not null default ((now() at time zone 'America/Sao_Paulo')::date),
  add column bounce_base_sent bigint not null default 0,
  add column bounce_base_bounced bigint not null default 0,
  add column imap_uid_validity text;
update mailboxes
   set counters_date = (coalesce(last_sent_at, updated_at) at time zone 'America/Sao_Paulo')::date;
-- A nota passa a ser medida pelas entregas. Sem amostra, fica vazia em vez de 100.
alter table mailboxes alter column warmup_score drop default, alter column warmup_score drop not null;
update mailboxes set warmup_score = null;

-- 2. Uma entrega sem confirmação retém só o contato. A caixa continua enviando.
alter table outreach_dispatches add column uncertain_at timestamptz, add column error text;
update outreach_dispatches
   set uncertain_at = now(), error = 'Envio anterior sem confirmação.'
 where sent_at is null;
drop index outreach_one_pending_mailbox;
create unique index outreach_one_pending_mailbox on outreach_dispatches (mailbox_id)
  where sent_at is null and uncertain_at is null;
create index outreach_uncertain_idx on outreach_dispatches (mailbox_id) where sent_at is null and uncertain_at is not null;
alter table campaign_leads add column send_failures integer not null default 0;
alter table automation_runs add column send_failures integer not null default 0;

-- 3. Mensagens que não puderam ser associadas. Guarda remetente e assunto, nunca o corpo.
alter table inbox_receipts
  add column from_email text,
  add column subject text,
  add column received_at timestamptz,
  add column dismissed_at timestamptz;
create index inbox_receipts_review_idx on inbox_receipts (mailbox_id, received_at desc)
  where outcome = 'review' and dismissed_at is null;
create index leads_domain_idx on leads (client_id, (split_part(lower(email), '@', 2)));

-- 4. Aquecimento medido: onde a mensagem chegou e quando deve ser respondida.
alter table warmup_logs drop constraint warmup_logs_status_check;
alter table warmup_logs add constraint warmup_logs_status_check
  check (status in ('sent', 'delivered', 'replied', 'rescued_from_spam', 'failed'));
alter table warmup_logs
  add column landed text check (landed in ('inbox', 'spam')),
  add column reply_due_at timestamptz,
  add column replied_at timestamptz;
update warmup_logs set landed = 'spam' where status = 'rescued_from_spam';
create index warmup_logs_message_idx on warmup_logs (to_mailbox_id, message_id) where message_id is not null;
create index warmup_logs_reply_idx on warmup_logs (reply_due_at) where reply_due_at is not null and replied_at is null;

-- 5. Equipe e acesso. Só o hash dos links é guardado.
alter table users add column email_verified_at timestamptz;
update users set email_verified_at = created_at;
create table organization_invites (
  id bigint generated always as identity primary key,
  organization_id bigint not null references organizations(id) on delete cascade,
  email text not null,
  role text not null check (role in ('admin', 'member')),
  token_hash text not null unique,
  invited_by bigint references users(id) on delete set null,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index organization_invites_open_uidx on organization_invites (organization_id, lower(email))
  where accepted_at is null;
create table account_links (
  token_hash text primary key,
  user_id bigint not null references users(id) on delete cascade,
  purpose text not null check (purpose in ('reset', 'verify')),
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index account_links_user_idx on account_links (user_id);
create table auth_attempts (
  key text primary key,
  attempts integer not null default 1,
  since_at timestamptz not null default now()
);
create index auth_attempts_since_idx on auth_attempts (since_at);
