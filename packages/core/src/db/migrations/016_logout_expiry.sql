-- Existing receipts have no known expiry. Preserve them and their replay protection.
alter table overroi_logout_jtis add column if not exists expires_at timestamptz;
