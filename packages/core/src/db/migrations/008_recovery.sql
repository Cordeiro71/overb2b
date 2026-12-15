-- History is a separate, reversible layer. Neither import nor rollback replays live IMAP.
alter table clients add column recovery_paused boolean not null default false;
create table recovery_imports (
  id bigint generated always as identity primary key,
  organization_id bigint not null,
  client_id bigint not null,
  mailbox_id bigint not null references mailboxes(id) on delete cascade,
  requested_by bigint not null,
  source text not null check (source in ('imap','csv')),
  status text not null check (status in ('queued','reading','preview','applied','failed','cancelled','undone')),
  since_at timestamptz not null,
  until_at timestamptz not null,
  include_sent boolean not null,
  sent_covered boolean not null default false,
  scanned integer not null default 0,
  skipped integer not null default 0,
  processed integer not null default 0,
  cursor_data jsonb not null default '{}',
  error text,
  lease_until timestamptz,
  lease_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id,client_id,id),
  foreign key (organization_id,client_id) references clients(organization_id,id) on delete cascade,
  foreign key (organization_id,requested_by) references users(organization_id,id),
  check (since_at < until_at and until_at-since_at <= interval '2160 hours')
);
create unique index recovery_import_running on recovery_imports(mailbox_id)
  where status in ('queued','reading','preview','failed');
create index recovery_import_scope on recovery_imports(organization_id,client_id,id desc);
alter table threads add column history_origin bigint references recovery_imports(id) on delete set null;

create table recovery_entries (
  id bigint generated always as identity primary key,
  organization_id bigint not null,
  client_id bigint not null,
  import_id bigint not null,
  thread_id bigint,
  fingerprint text not null,
  email text not null,
  subject text not null,
  body_text text not null,
  sent_at timestamptz not null,
  direction text not null check(direction in ('inbound','outbound')),
  message_id text,
  in_reply_to text,
  auto_reply boolean not null default false,
  opt_out boolean not null default false,
  foreign key (organization_id,client_id,import_id) references recovery_imports(organization_id,client_id,id) on delete cascade,
  foreign key (organization_id,client_id,thread_id) references threads(organization_id,client_id,id) on delete cascade,
  unique(import_id,fingerprint)
);
create index recovery_thread_history on recovery_entries(thread_id,sent_at desc);
create index recovery_entry_contact on recovery_entries(organization_id,client_id,email,fingerprint);

create view conversation_messages as
  select m.id,m.organization_id,m.thread_id,m.mailbox_id,m.from_email,m.to_email,m.subject,m.body_text,
    m.sent_at,m.direction,m.message_id,m.in_reply_to,false as historical,false as auto_reply,null::text as source,true as sent_covered
  from messages m where not m.is_warmup and not m.is_bounce
  union all
  select -e.id,e.organization_id,e.thread_id,i.mailbox_id,
    case when e.direction='inbound' then e.email else b.email end,
    case when e.direction='inbound' then b.email else e.email end,e.subject,e.body_text,e.sent_at,
    e.direction,e.message_id,e.in_reply_to,true,e.auto_reply,i.source,i.sent_covered
  from recovery_entries e join recovery_imports i on i.id=e.import_id
  join mailboxes b on b.id=i.mailbox_id and b.organization_id=i.organization_id and b.client_id=i.client_id
  where i.status='applied' and e.thread_id is not null and not exists (
    select 1 from messages m where m.mailbox_id=i.mailbox_id and m.message_id=e.message_id
  );

create table recovery_actions (
  id bigint generated always as identity primary key,
  organization_id bigint not null,
  client_id bigint not null,
  thread_id bigint not null,
  actor_id bigint not null,
  request_key uuid not null,
  item_key text not null,
  action text not null check (action in ('assign','snooze','resolved','dismiss','block','meeting','reply_pending','reply')),
  details jsonb not null default '{}',
  created_at timestamptz not null default now(),
  unique (organization_id,request_key),
  foreign key (organization_id,client_id,thread_id) references threads(organization_id,client_id,id) on delete cascade,
  foreign key (organization_id,actor_id) references users(organization_id,id)
);
create index recovery_actions_thread on recovery_actions(thread_id,created_at desc);
create index recovery_actions_scope on recovery_actions(organization_id,client_id,created_at desc);

create function recovery_subject(raw text) returns text language sql immutable strict as $$
 select trim(regexp_replace(lower(raw),'^([[:space:]]*(re|res|fw|fwd|enc):[[:space:]]*)+',''))
$$;
create unique index recovery_unique_message on recovery_entries(import_id,message_id) where message_id is not null;

-- Guard both schedulers from cold outreach to a contact (or their linked company)
-- with a historical human reply. Removing the batch only releases this layer.
alter view outreach_eligible rename to outreach_without_history;
create view outreach_eligible as
  select l.* from outreach_without_history l
  where not exists (
    select 1 from recovery_entries e join recovery_imports i on i.id=e.import_id
      left join leads respondent on respondent.organization_id=e.organization_id
        and respondent.client_id=e.client_id and lower(respondent.email)=e.email
    where e.organization_id=l.organization_id and e.client_id=l.client_id
      and i.status='applied' and e.thread_id is not null and e.direction='inbound' and not e.auto_reply
      and (e.email=lower(l.email) or respondent.company_id=l.company_id)
  );
create index recovery_human_contact on recovery_entries(organization_id,client_id,email,import_id)
  where thread_id is not null and direction='inbound' and not auto_reply;
create unique index recovery_one_pending_reply on recovery_actions(thread_id) where action='reply_pending';
create index recovery_contact_threads on threads(organization_id,client_id,lower(contact_email));
