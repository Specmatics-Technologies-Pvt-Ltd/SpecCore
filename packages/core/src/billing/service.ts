import type { Account } from "../accounts";
import type { Db } from "../db";
import { ApiError } from "../errors";
import { getPlan } from "../products";
import { getSubscription, joinProduct } from "../subscriptions";
import type { BillingEvent, BillingProvider } from "./types";

/** Opens a provider checkout for a paid plan and remembers which plan is being bought. */
export async function startCheckout(
  db: Db,
  provider: BillingProvider,
  input: { account: Account; product: string; plan: string; returnUrl: string },
): Promise<{ url: string }> {
  const plan = await getPlan(db, input.product, input.plan);
  if (!plan) throw new ApiError(404, "unknown_plan", `There is no "${input.plan}" plan for ${input.product}.`);
  if (!plan.priceCents) throw new ApiError(400, "plan_is_free", `The ${plan.name} plan is free and needs no checkout.`);
  const planRef = plan.providerRefs[provider.name];
  if (!planRef) {
    throw new ApiError(409, "plan_not_configured", `The ${plan.name} plan has not been set up at ${provider.name} yet.`);
  }

  await joinProduct(db, input.account.id, input.product);
  const current = await getSubscription(db, input.account.id, input.product);
  if (current?.plan === plan.name && current.status === "active") {
    throw new ApiError(409, "already_subscribed", `You are already on the ${plan.name} plan.`);
  }

  // Already paying through this provider: move the running subscription instead of starting a second one.
  const running = current && current.plan !== "free" && current.status === "active" && current.provider === provider.name;
  if (running && current.provider_subscription_id && provider.changePlan) {
    await provider.changePlan(current.provider_subscription_id, planRef);
    await db.query("update subscriptions set plan = $3, pending_plan = null, updated_at = now() where account_id = $1 and product = $2", [
      input.account.id,
      input.product,
      plan.name,
    ]);
    return { url: input.returnUrl };
  }

  const checkout = await provider.createCheckout({
    accountId: input.account.id,
    email: input.account.email,
    product: input.product,
    plan: plan.name,
    planRef,
    returnUrl: input.returnUrl,
  });
  await db.query(
    `update subscriptions set pending_plan = $3, provider = $4, provider_subscription_id = $5, updated_at = now()
      where account_id = $1 and product = $2`,
    [input.account.id, input.product, plan.name, provider.name, checkout.subscriptionId],
  );
  return { url: checkout.url };
}

/**
 * Cancels at the provider. The plan drops to free when the provider confirms with its own event.
 * Returns the day the subscription ends when the provider lets the paid period run out.
 */
export async function cancelSubscription(db: Db, provider: BillingProvider, accountId: string, product: string): Promise<Date | null> {
  const current = await getSubscription(db, accountId, product);
  if (!current?.provider_subscription_id || current.plan === "free") {
    throw new ApiError(409, "no_subscription", "There is no paid subscription to cancel.");
  }
  if (current.provider !== provider.name) {
    throw new ApiError(409, "provider_mismatch", `This subscription is billed by ${current.provider}, which is not the configured provider.`);
  }
  const endsAt = await provider.cancel(current.provider_subscription_id);
  if (endsAt) {
    await db.query("update subscriptions set cancel_at = $3, updated_at = now() where account_id = $1 and product = $2", [accountId, product, endsAt]);
  }
  return endsAt ?? null;
}

/**
 * Applies one provider event. Returns false if this event was already handled.
 * The subscription is found by the provider's id, or by the account and product the checkout attached.
 */
export async function applyBillingEvent(db: Db, providerName: string, event: BillingEvent): Promise<boolean> {
  const client = await db.connect();
  try {
    await client.query("begin");

    let row: { account_id: string; product: string; plan: string; pending_plan: string | null } | undefined;
    if (event.subscriptionId) {
      const res = await client.query(
        "select account_id, product, plan, pending_plan from subscriptions where provider_subscription_id = $1 for update",
        [event.subscriptionId],
      );
      row = res.rows[0];
    }
    if (!row && event.startedAs) {
      const res = await client.query(
        "select account_id, product, plan, pending_plan from subscriptions where provider_subscription_id = $1 for update",
        [event.startedAs],
      );
      row = res.rows[0];
    }
    if (!row && event.metadata?.account_id && event.metadata.product) {
      const res = await client.query(
        "select account_id, product, plan, pending_plan from subscriptions where account_id = $1 and product = $2 for update",
        [event.metadata.account_id, event.metadata.product],
      );
      row = res.rows[0];
    }

    // The price the provider is billing decides the plan; what the checkout attached is the fallback.
    let billedPlan: string | undefined;
    if (row && event.planRef) {
      const res = await client.query("select name from plans where product = $1 and provider_refs ->> $2 = $3", [row.product, providerName, event.planRef]);
      billedPlan = res.rows[0]?.name;
    }
    const paidPlan = row ? (billedPlan ?? event.metadata?.plan ?? row.pending_plan ?? row.plan) : undefined;
    const recorded = await client.query(
      `insert into billing_events (provider, event_id, type, account_id, product, plan, amount_cents, currency, payload)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       on conflict (provider, event_id) do nothing`,
      [
        providerName,
        event.id,
        event.type,
        row?.account_id ?? null,
        row?.product ?? null,
        event.type === "subscription_cancelled" ? (row?.plan ?? null) : (paidPlan ?? null),
        event.amountCents ?? null,
        event.currency ?? null,
        JSON.stringify(event.raw),
      ],
    );
    if (!recorded.rowCount) {
      await client.query("rollback");
      return false;
    }

    if (row) {
      const key = [row.account_id, row.product];
      if (event.type === "subscription_active" || event.type === "payment_succeeded" || event.type === "subscription_updated") {
        await client.query(
          `update subscriptions set plan = $3, pending_plan = null, status = 'active', provider = $4,
                  provider_subscription_id = coalesce($5, provider_subscription_id),
                  current_period_end = coalesce($6, current_period_end),
                  cancel_at = case when $7 then $8::timestamptz else cancel_at end, updated_at = now()
            where account_id = $1 and product = $2`,
          [...key, paidPlan, providerName, event.subscriptionId ?? null, event.periodEnd ?? null, event.endsAt !== undefined, event.endsAt ?? null],
        );
      } else if (event.type === "payment_failed") {
        await client.query(
          "update subscriptions set status = 'past_due', updated_at = now() where account_id = $1 and product = $2",
          key,
        );
      } else if (event.type === "subscription_cancelled") {
        await client.query(
          `update subscriptions set plan = 'free', pending_plan = null, status = 'cancelled',
                  provider_subscription_id = null, current_period_end = null, cancel_at = null, updated_at = now()
            where account_id = $1 and product = $2`,
          key,
        );
      }
    }
    await client.query("commit");
    return true;
  } catch (err) {
    await client.query("rollback");
    throw err;
  } finally {
    client.release();
  }
}
