import type { Db } from "./db";

export interface UsageEvent {
  accountId: string;
  product: string;
  units: number;
  ref?: string;
}

export async function recordUsage(db: Db, event: UsageEvent): Promise<void> {
  await db.query(
    "insert into usage_events (account_id, product, units, ref) values ($1, $2, $3, $4)",
    [event.accountId, event.product, event.units, event.ref ?? null],
  );
}

/** Units used by an account for a product since the start of the current calendar month (UTC). */
export async function usageThisMonth(db: Db, accountId: string, product: string): Promise<number> {
  const res = await db.query(
    `select coalesce(sum(units), 0)::int as used
       from usage_events
      where account_id = $1 and product = $2
        and created_at >= date_trunc('month', now() at time zone 'utc') at time zone 'utc'`,
    [accountId, product],
  );
  return res.rows[0].used as number;
}

/** Units used by an account for a product since midnight UTC today. */
export async function usageToday(db: Db, accountId: string, product: string): Promise<number> {
  const res = await db.query(
    `select coalesce(sum(units), 0)::int as used
       from usage_events
      where account_id = $1 and product = $2
        and created_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc'`,
    [accountId, product],
  );
  return res.rows[0].used as number;
}
