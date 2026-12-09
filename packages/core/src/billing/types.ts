/**
 * The billing contract. The platform only ever talks to this interface; each payment
 * provider (Razorpay, Stripe, Paddle, ...) is one adapter that implements it.
 */
export interface CheckoutInput {
  accountId: string;
  email: string;
  product: string;
  plan: string;
  /** The plan's id at this provider, e.g. a Razorpay plan id or a Stripe price id. */
  planRef: string;
  /** Where the customer lands after paying or giving up. */
  returnUrl: string;
}

export interface CheckoutResult {
  /** The provider's id for what was started. May be replaced by the real subscription id in a later event. */
  subscriptionId: string;
  /** The provider-hosted payment page to send the customer to. */
  url: string;
}

/**
 * What a provider's webhook means, in the platform's own words.
 * - subscription_active: the customer has paid for the first time; switch them to the plan.
 * - payment_succeeded: a renewal was paid.
 * - payment_failed: a charge failed; the provider is retrying.
 * - subscription_updated: the plan, the paid period or a planned end changed; record it quietly.
 * - subscription_cancelled: the subscription has ended; move the customer back to the free plan.
 * - ignored: an event the platform does not act on.
 */
export type BillingEventType =
  | "subscription_active"
  | "payment_succeeded"
  | "payment_failed"
  | "subscription_updated"
  | "subscription_cancelled"
  | "ignored";

export interface BillingEvent {
  /** The provider's unique id for this delivery; used to drop duplicates. */
  id: string;
  type: BillingEventType;
  subscriptionId?: string;
  periodEnd?: Date;
  amountCents?: number;
  currency?: string;
  /** The provider's id of the plan now being billed. When present it decides the plan. */
  planRef?: string;
  /** The id the checkout was started with, when the provider gives the subscription a new one. */
  startedAs?: string;
  /** When a cancelled subscription will end. Null: nothing is planned. Left out: not known from this event. */
  endsAt?: Date | null;
  /** What the adapter attached at checkout and the provider echoed back. */
  metadata?: { account_id?: string; product?: string; plan?: string };
  raw: unknown;
}

export type Headers = Record<string, string | string[] | undefined>;

export interface BillingProvider {
  readonly name: string;
  createCheckout(input: CheckoutInput): Promise<CheckoutResult>;
  /** Cancels. A provider that lets the paid period run out returns the day the subscription ends. */
  cancel(subscriptionId: string): Promise<Date | void>;
  /** Moves a running subscription to another plan. Providers without it need a new checkout. */
  changePlan?(subscriptionId: string, planRef: string): Promise<void>;
  /** Verifies the signature and translates the event. Throws ApiError(400, "invalid_signature") if it is not genuine. */
  parseWebhook(rawBody: string, headers: Headers): BillingEvent;
}

export function header(headers: Headers, name: string): string {
  const value = headers[name.toLowerCase()];
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

export function metadataOf(source: unknown): BillingEvent["metadata"] {
  if (!source || typeof source !== "object") return undefined;
  const { account_id, product, plan } = source as Record<string, unknown>;
  const pick = (v: unknown) => (typeof v === "string" && v ? v : undefined);
  return { account_id: pick(account_id), product: pick(product), plan: pick(plan) };
}
