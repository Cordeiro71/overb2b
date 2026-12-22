-- Review of December 2026. Nothing here removes data.

-- The logout notice of OverRoi ID keeps each token id until it expires. The column was missing, so every notice failed.
alter table overroi_logout_jtis
  add column if not exists expires_at timestamptz not null default now()+interval '1 day';
create index if not exists overroi_logout_jtis_expires_idx on overroi_logout_jtis (expires_at);

-- AI already used but not charged yet. The worker tries again with the same key.
alter table ai_usage_logs add column if not exists charge_pending boolean not null default false;
create index if not exists ai_usage_logs_pending_idx on ai_usage_logs (created_at) where charge_pending;

-- What a mailbox was doing before a person paused it, so resuming does not skip the warmup or the bounce lock.
alter table mailboxes add column if not exists resume_status text;

-- A server that refused or did not answer rests before the next attempt, instead of burning through the contacts.
alter table mailboxes add column if not exists send_retry_at timestamptz;

-- Every reply is reserved before it leaves. 'answer' is one written outside the daily queue, so the queue numbers do not change.
alter table recovery_actions drop constraint recovery_actions_action_check;
alter table recovery_actions add constraint recovery_actions_action_check
  check (action in ('assign','snooze','resolved','dismiss','block','meeting','reply_pending','reply','answer'));
