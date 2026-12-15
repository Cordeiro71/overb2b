-- Municipality of the originating establishment. Historical imports have no reliable IBGE code.
alter table radar_accounts add column market_municipality text
  check (market_municipality ~ '^[0-9]{7}$');
