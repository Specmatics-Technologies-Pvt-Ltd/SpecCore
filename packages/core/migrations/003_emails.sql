-- Every email the platform tried to send, so an operator can see what a customer was told.
create table emails (
  id bigint generated always as identity primary key,
  account_id text references accounts(id) on delete set null,
  product text,
  kind text not null,
  recipient text not null,
  subject text not null,
  status text not null check (status in ('sent', 'failed')),
  error text,
  provider text not null,
  created_at timestamptz not null default now()
);
create index emails_time on emails (created_at desc);
