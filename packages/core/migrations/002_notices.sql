-- Emails already sent for a period, so a customer is told once that they are near or at a limit.
create table notices (
  account_id text not null references accounts(id) on delete cascade,
  product text not null,
  kind text not null,
  period text not null,
  sent_at timestamptz not null default now(),
  primary key (account_id, product, kind, period)
);
