-- One account per person, shared by every product.
create table accounts (
  id text primary key,
  email text not null unique,
  name text,
  -- "<identity provider>:<their user id>", set the first time the person signs in.
  idp_subject text unique,
  -- 'operator' may use the console; everyone else is a 'customer'.
  role text not null default 'customer' check (role in ('customer', 'operator')),
  created_at timestamptz not null default now()
);

-- Products register themselves here at start-up so the console can list them.
create table products (
  id text primary key,
  name text not null,
  unit text not null default 'units',
  url text,
  created_at timestamptz not null default now()
);

create table plans (
  product text not null references products(id) on delete cascade,
  name text not null,
  position integer not null default 0,
  included integer not null,
  daily integer,
  overage boolean not null default false,
  overage_cap_multiple integer,
  price_cents integer not null default 0,
  currency text not null default 'USD',
  -- The plan's id at each billing provider, e.g. {"razorpay": "plan_x", "stripe": "price_y"}.
  provider_refs jsonb not null default '{}',
  primary key (product, name)
);

-- Which products an account has joined, and its plan on each.
create table subscriptions (
  account_id text not null references accounts(id) on delete cascade,
  product text not null,
  plan text not null default 'free',
  -- The plan being bought while a checkout is open; becomes `plan` when the provider confirms payment.
  pending_plan text,
  status text not null default 'active' check (status in ('active', 'past_due', 'cancelled')),
  provider text,
  provider_subscription_id text unique,
  current_period_end timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (account_id, product)
);

create table api_keys (
  id text primary key,
  account_id text not null references accounts(id) on delete cascade,
  product text not null,
  name text not null,
  prefix text not null,
  key_hash text not null unique,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
create index api_keys_account_product on api_keys (account_id, product);

create table usage_events (
  id bigint generated always as identity primary key,
  account_id text not null references accounts(id) on delete cascade,
  product text not null,
  units integer not null,
  ref text,
  created_at timestamptz not null default now()
);
create index usage_events_account_product_time on usage_events (account_id, product, created_at);
create index usage_events_product_time on usage_events (product, created_at);

-- Signed-in sessions. Only a hash of the token is stored.
create table sessions (
  token_hash text primary key,
  account_id text not null references accounts(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

-- Every payment event received, in one provider-neutral shape. The unique key makes redelivery harmless.
create table billing_events (
  id bigint generated always as identity primary key,
  provider text not null,
  event_id text not null,
  type text not null,
  account_id text references accounts(id) on delete set null,
  product text,
  plan text,
  amount_cents integer,
  currency text,
  payload jsonb,
  received_at timestamptz not null default now(),
  unique (provider, event_id)
);
create index billing_events_time on billing_events (received_at desc);
