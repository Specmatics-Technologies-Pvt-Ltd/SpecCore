import type { Db } from "./db";
import type { Plan } from "./plans";

export interface PlanDefinition extends Plan {
  /** Monthly price in the smallest currency unit (cents). 0 for a free plan. */
  priceCents?: number;
  currency?: string;
}

export interface ProductDefinition {
  id: string;
  name: string;
  /** What is metered, in the plural: "pages", "emails", "requests". */
  unit: string;
  url?: string;
  /** Short prefix for this product's API keys, e.g. "edp" gives edp_live_... Defaults to "sk". */
  keyPrefix?: string;
  plans: PlanDefinition[];
}

export interface PlanRow extends PlanDefinition {
  product: string;
  providerRefs: Record<string, string>;
}

/**
 * Records a product and its plans so the platform and console know about them.
 * Safe to call on every start: limits and prices are updated, provider plan ids are kept.
 */
export async function registerProduct(db: Db, product: ProductDefinition): Promise<void> {
  await db.query(
    `insert into products (id, name, unit, url, key_prefix) values ($1, $2, $3, $4, $5)
     on conflict (id) do update set name = excluded.name, unit = excluded.unit, url = excluded.url, key_prefix = excluded.key_prefix`,
    [product.id, product.name, product.unit, product.url ?? null, keyPrefix(product.keyPrefix)],
  );
  for (const [position, plan] of product.plans.entries()) {
    await db.query(
      `insert into plans (product, name, position, included, daily, overage, overage_cap_multiple, price_cents, currency)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       on conflict (product, name) do update set
         position = excluded.position, included = excluded.included, daily = excluded.daily,
         overage = excluded.overage, overage_cap_multiple = excluded.overage_cap_multiple,
         price_cents = excluded.price_cents, currency = excluded.currency`,
      [
        product.id,
        plan.name,
        position,
        plan.included,
        plan.daily ?? null,
        plan.overage,
        plan.overageCapMultiple ?? null,
        plan.priceCents ?? 0,
        plan.currency ?? "USD",
      ],
    );
  }
}

function keyPrefix(value: string | undefined): string {
  const prefix = value ?? "sk";
  if (!/^[a-z][a-z0-9]{1,11}$/.test(prefix)) throw new Error(`keyPrefix must be 2 to 12 lowercase letters or digits (got "${prefix}").`);
  return prefix;
}

function toPlan(row: Record<string, unknown>): PlanRow {
  return {
    product: row.product as string,
    name: row.name as string,
    included: row.included as number,
    daily: (row.daily as number | null) ?? undefined,
    overage: row.overage as boolean,
    overageCapMultiple: (row.overage_cap_multiple as number | null) ?? undefined,
    priceCents: row.price_cents as number,
    currency: row.currency as string,
    providerRefs: row.provider_refs as Record<string, string>,
  };
}

export async function listPlans(db: Db, product: string): Promise<PlanRow[]> {
  const res = await db.query("select * from plans where product = $1 order by position", [product]);
  return res.rows.map(toPlan);
}

export async function getPlan(db: Db, product: string, name: string): Promise<PlanRow | null> {
  const res = await db.query("select * from plans where product = $1 and name = $2", [product, name]);
  return res.rows[0] ? toPlan(res.rows[0]) : null;
}

export async function productExists(db: Db, product: string): Promise<boolean> {
  const res = await db.query("select 1 from products where id = $1", [product]);
  return (res.rowCount ?? 0) > 0;
}

/** Stores the id a billing provider gave this plan, e.g. a Razorpay plan id or a Stripe price id. */
export async function setProviderRef(db: Db, product: string, plan: string, provider: string, ref: string): Promise<boolean> {
  const res = await db.query(
    "update plans set provider_refs = provider_refs || jsonb_build_object($3::text, $4::text) where product = $1 and name = $2",
    [product, plan, provider, ref],
  );
  return (res.rowCount ?? 0) > 0;
}
