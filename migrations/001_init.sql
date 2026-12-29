-- Site content and customer records, one JSON document per row.
-- cms   public site content (editors write)      draft  unpublished articles
-- leads what a customer sent (id = visitor id)    desk   the company's answers to that customer
-- crm   internal notes, never shown to customers
create table documents (
  collection text not null check (collection in ('cms','draft','leads','desk','crm')),
  id         text not null check (length(id) between 1 and 200),
  data       jsonb not null,
  version    integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (collection, id)
);
create table admins (
  id            bigint generated always as identity primary key,
  email         text not null unique,
  password_hash text not null,
  created_at    timestamptz not null default now()
);
create table sessions (
  token_hash text primary key,
  admin_id   bigint not null references admins(id) on delete cascade,
  expires_at timestamptz not null
);
create table assets (
  id           text primary key,
  content_type text not null,
  size_bytes   integer not null,
  created_at   timestamptz not null default now()
);
