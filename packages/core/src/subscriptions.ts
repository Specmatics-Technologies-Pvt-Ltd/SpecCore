import type { Db } from "./db";

export interface Subscription {
  account_id: string;
  product: string;
  plan: string;
  pending_plan: string | null;
  status: "active" | "past_due" | "cancelled";
  provider: string | null;
  provider_subscription_id: string | null;
  current_period_end: string | null;
  /** The day a cancelled subscription ends, while it is still running. */
  cancel_at: string | null;
}

/** Makes sure the account has joined the product, on the free plan if it is new. Returns true the first time. */
export async function joinProduct(db: Db, accountId: string, product: string): Promise<boolean> {
  const res = await db.query(
    "insert into subscriptions (account_id, product) values ($1, $2) on conflict (account_id, product) do nothing",
    [accountId, product],
  );
  return (res.rowCount ?? 0) > 0;
}

export async function getSubscription(db: Db, accountId: string, product: string): Promise<Subscription | null> {
  const res = await db.query("select * from subscriptions where account_id = $1 and product = $2", [accountId, product]);
  return (res.rows[0] as Subscription | undefined) ?? null;
}

export async function listSubscriptions(db: Db, accountId: string): Promise<Subscription[]> {
  const res = await db.query("select * from subscriptions where account_id = $1 order by created_at", [accountId]);
  return res.rows as Subscription[];
}

/** Sets the plan directly, without a payment. For operators, scripts and tests. */
export async function setPlan(db: Db, accountId: string, product: string, plan: string): Promise<void> {
  await db.query(
    `insert into subscriptions (account_id, product, plan) values ($1, $2, $3)
     on conflict (account_id, product) do update set plan = excluded.plan, status = 'active', updated_at = now()`,
    [accountId, product, plan],
  );
}
