import type { Db } from "./db";

/** Read-only queries behind the operator console. */

export interface ProductSummary {
  id: string;
  name: string;
  unit: string;
  url: string | null;
  customers: number;
  paying: number;
  units_30d: number;
  /** Monthly recurring revenue per currency, in cents: sum of the price of every active paid plan. */
  mrr: Record<string, number>;
}

export async function productSummaries(db: Db): Promise<ProductSummary[]> {
  const res = await db.query(
    `select p.id, p.name, p.unit, p.url,
            (select count(*)::int from subscriptions s where s.product = p.id) as customers,
            (select count(*)::int from subscriptions s where s.product = p.id and s.plan <> 'free' and s.status <> 'cancelled') as paying,
            (select coalesce(sum(u.units), 0)::int from usage_events u
              where u.product = p.id and u.created_at > now() - interval '30 days') as units_30d,
            (select coalesce(jsonb_object_agg(t.currency, t.cents), '{}'::jsonb) from (
               select pl.currency, sum(pl.price_cents)::int as cents
                 from subscriptions s join plans pl on pl.product = s.product and pl.name = s.plan
                where s.product = p.id and s.status = 'active' and pl.price_cents > 0
                group by pl.currency) t) as mrr
       from products p order by p.created_at`,
  );
  return res.rows as ProductSummary[];
}

export interface Overview {
  accounts: number;
  new_accounts_30d: number;
  products: number;
  paying: number;
  past_due: number;
  mrr: Record<string, number>;
}

export async function overview(db: Db): Promise<Overview> {
  const res = await db.query(
    `select (select count(*)::int from accounts) as accounts,
            (select count(*)::int from accounts where created_at > now() - interval '30 days') as new_accounts_30d,
            (select count(*)::int from products) as products,
            (select count(*)::int from subscriptions where plan <> 'free' and status <> 'cancelled') as paying,
            (select count(*)::int from subscriptions where status = 'past_due') as past_due,
            (select coalesce(jsonb_object_agg(t.currency, t.cents), '{}'::jsonb) from (
               select pl.currency, sum(pl.price_cents)::int as cents
                 from subscriptions s join plans pl on pl.product = s.product and pl.name = s.plan
                where s.status = 'active' and pl.price_cents > 0 group by pl.currency) t) as mrr`,
  );
  return res.rows[0] as Overview;
}

/** Units used per day for the last `days` days (UTC), with zero-filled gaps. One product, or all when omitted. */
export async function usageByDay(db: Db, days: number, product?: string): Promise<Array<{ day: string; units: number }>> {
  const res = await db.query(
    `select to_char(d.day, 'YYYY-MM-DD') as day, coalesce(sum(u.units), 0)::int as units
       from generate_series(
              date_trunc('day', now() at time zone 'utc') - make_interval(days => $1::int - 1),
              date_trunc('day', now() at time zone 'utc'), interval '1 day') as d(day)
       left join usage_events u
              on date_trunc('day', u.created_at at time zone 'utc') = d.day
             and ($2::text is null or u.product = $2)
      group by d.day order by d.day`,
    [days, product ?? null],
  );
  return res.rows as Array<{ day: string; units: number }>;
}

export interface CustomerRow {
  id: string;
  email: string;
  name: string | null;
  role: string;
  created_at: string;
  subscriptions: Array<{ product: string; plan: string; status: string }>;
  units_30d: number;
}

export async function listCustomers(
  db: Db,
  options: { search?: string; product?: string; limit?: number; offset?: number } = {},
): Promise<{ total: number; customers: CustomerRow[] }> {
  const where = `($1::text is null or a.email ilike '%' || $1 || '%' or a.name ilike '%' || $1 || '%')
             and ($2::text is null or exists (select 1 from subscriptions s where s.account_id = a.id and s.product = $2))`;
  const args = [options.search?.trim() || null, options.product || null];
  const total = await db.query(`select count(*)::int as n from accounts a where ${where}`, args);
  const res = await db.query(
    `select a.id, a.email, a.name, a.role, a.created_at,
            coalesce((select jsonb_agg(jsonb_build_object('product', s.product, 'plan', s.plan, 'status', s.status) order by s.created_at)
                        from subscriptions s where s.account_id = a.id), '[]'::jsonb) as subscriptions,
            (select coalesce(sum(u.units), 0)::int from usage_events u
              where u.account_id = a.id and u.created_at > now() - interval '30 days') as units_30d
       from accounts a where ${where}
      order by a.created_at desc limit $3 offset $4`,
    [...args, Math.min(options.limit ?? 50, 200), options.offset ?? 0],
  );
  return { total: total.rows[0].n as number, customers: res.rows as CustomerRow[] };
}

export interface BillingEventRow {
  id: string;
  provider: string;
  type: string;
  account_id: string | null;
  email: string | null;
  product: string | null;
  plan: string | null;
  amount_cents: number | null;
  currency: string | null;
  received_at: string;
}

export async function recentBillingEvents(db: Db, options: { accountId?: string; limit?: number } = {}): Promise<BillingEventRow[]> {
  const res = await db.query(
    `select e.id::text, e.provider, e.type, e.account_id, a.email, e.product, e.plan, e.amount_cents, e.currency, e.received_at
       from billing_events e left join accounts a on a.id = e.account_id
      where e.type <> 'ignored' and ($1::text is null or e.account_id = $1)
      order by e.received_at desc limit $2`,
    [options.accountId ?? null, Math.min(options.limit ?? 50, 200)],
  );
  return res.rows as BillingEventRow[];
}
