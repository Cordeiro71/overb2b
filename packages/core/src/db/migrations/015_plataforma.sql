-- Serviços contratados pela OverRoi (validação, caixas, aquecimento) ficam fora das organizações dos clientes.
-- Planos e limites vêm do OverRoi ID. Aqui fica só a última resposta e o que já foi usado.

-- Uma linha só. As chaves valem para toda a instalação e nunca saem do servidor.
create table platform_settings (
  id boolean primary key default true check (id),
  settings_enc text not null,
  updated_by bigint references users(id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table organizations
  add column plan_snapshot jsonb,
  add column plan_checked_at timestamptz,
  -- Falso quando o OverRoi ID responde que a conta não tem plano. Para os envios e a IA.
  add column plan_active boolean not null default true,
  add column validation_used integer not null default 0 check (validation_used >= 0),
  add column validation_period timestamptz;

-- Caixas entregues prontas: a organização usa, mas não vê o acesso nem altera o envio.
alter table mailboxes
  add column managed boolean not null default false,
  add column supplier_uid text unique,
  -- A caixa cancelada continua paga, e ocupa uma vaga do plano, até esta data.
  add column paid_until timestamptz,
  add column supplier_cancelled_at timestamptz,
  -- Aquecimento por serviço externo (warmup_mode = 'external').
  add column warmup_ref text,
  add column warmup_filter text,
  add column warmup_state text check (warmup_state in ('active', 'paused')),
  add column warmup_error text,
  add column warmup_checked_at timestamptz;

create table mail_domains (
  id bigint generated always as identity primary key,
  organization_id bigint not null references organizations(id) on delete cascade,
  name text not null check (name = lower(name)),
  source text not null check (source in ('nameservers', 'cloudflare', 'bought')),
  status text not null default 'preparing'
    check (status in ('waiting_dns', 'preparing', 'active', 'expired', 'failed', 'removed')),
  nameservers text[] not null default '{}',
  supplier_uid text,
  error text,
  created_by bigint references users(id) on delete set null,
  created_at timestamptz not null default now(),
  checked_at timestamptz
);
-- Um domínio pertence a uma organização só.
create unique index mail_domains_name_uidx on mail_domains (name) where status not in ('failed', 'removed');
create index mail_domains_org_idx on mail_domains (organization_id, created_at desc);

create table mailbox_orders (
  id bigint generated always as identity primary key,
  organization_id bigint not null references organizations(id) on delete cascade,
  client_id bigint references clients(id) on delete set null,
  domain_id bigint not null references mail_domains(id) on delete cascade,
  first_name text not null,
  last_name text not null,
  username text not null check (username = lower(username)),
  status text not null default 'queued' check (status in ('queued', 'creating', 'done', 'failed', 'cancelled')),
  supplier_uid text unique,
  mailbox_id bigint references mailboxes(id) on delete set null,
  -- Preenchido antes de comprar. Se a resposta se perder, a compra é procurada antes de ser repetida.
  attempted_at timestamptz,
  next_try_at timestamptz not null default now(),
  locked_at timestamptz,
  -- O cliente lê `message`. O motivo técnico, com o fornecedor, fica em `detail`.
  message text,
  detail text,
  created_by bigint references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index mailbox_orders_address_uidx on mailbox_orders (domain_id, username)
  where status not in ('failed', 'cancelled');
create index mailbox_orders_open_idx on mailbox_orders (next_try_at) where status in ('queued', 'creating');
