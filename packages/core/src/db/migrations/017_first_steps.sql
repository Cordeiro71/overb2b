-- Aplicar antes da web e do motor. As caixas existentes exigem nova conferência explícita.
alter table mailboxes add column if not exists access_checked_at timestamptz;

create or replace function invalidate_mailbox_access() returns trigger language plpgsql as $$
begin
  if new.access_checked_at is not distinct from old.access_checked_at and (new.credentials_enc is distinct from old.credentials_enc or new.email is distinct from old.email
     or new.client_id is distinct from old.client_id or new.archived_at is distinct from old.archived_at) then
    new.access_checked_at := null;
  end if;
  return new;
end $$;
create trigger mailbox_access_changed before update of credentials_enc, email, client_id, archived_at
  on mailboxes for each row execute function invalidate_mailbox_access();

create table first_guide (
  organization_id bigint not null references organizations on delete cascade,
  user_id bigint not null references users on delete cascade,
  started_at timestamptz not null default now(),
  dismissed_at timestamptz,
  completed_at timestamptz,
  reopened boolean not null default false,
  primary key (organization_id,user_id)
);

create table first_clients (
  organization_id bigint not null,
  user_id bigint not null,
  client_id bigint not null references clients on delete cascade,
  started_at timestamptz not null default now(),
  dismissed_at timestamptz,
  reopened boolean not null default false,
  checked_at timestamptz,
  saved_at timestamptz,
  completed_at timestamptz,
  primary key (organization_id,user_id,client_id),
  foreign key (organization_id,user_id) references first_guide on delete cascade
);

create table first_drafts (
  organization_id bigint not null,
  user_id bigint not null,
  client_id bigint not null,
  campaign_id bigint not null unique references campaigns on delete cascade,
  mailbox_id bigint references mailboxes on delete set null,
  revision uuid not null,
  step_version text not null,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  primary key (organization_id,user_id,client_id),
  foreign key (organization_id,user_id,client_id) references first_clients on delete cascade
);

-- Sem endereço, assunto, texto ou credencial. O histórico comercial não usa esta tabela.
create table first_delivery (
  attempt uuid primary key,
  organization_id bigint not null,
  user_id bigint not null,
  client_id bigint not null,
  mailbox_id bigint not null,
  campaign_id bigint not null,
  revision uuid not null,
  state text not null check (state in ('sending','accepted','unknown','failed','confirmed')),
  sent_at timestamptz not null default now(),
  confirmed_at timestamptz,
  foreign key (organization_id,user_id) references first_guide on delete cascade
);
create index first_delivery_user_time on first_delivery(user_id,sent_at desc);
create index first_delivery_expiry on first_delivery(sent_at);
