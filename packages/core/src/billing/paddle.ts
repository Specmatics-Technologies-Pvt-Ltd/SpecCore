import { hmacHex, invalidSignature, parseJson, providerRequest, sameSignature } from "./http";
import { header, metadataOf, type BillingEvent, type BillingProvider, type CheckoutInput, type CheckoutResult, type Headers } from "./types";

export interface PaddleConfig {
  apiKey: string;
  webhookSecret: string;
  sandbox?: boolean;
  toleranceSeconds?: number;
  /**
   * The page that loads Paddle.js and opens the checkout, e.g. https://example.com/checkout.
   * Left out, Paddle uses the default payment link set in its dashboard.
   */
  checkoutUrl?: string;
}

/** Paddle Billing. Paddle is the seller on record; the checkout opens on the product's own page through Paddle.js. */
export class PaddleBilling implements BillingProvider {
  readonly name = "paddle";
  private readonly base: string;

  constructor(private readonly config: PaddleConfig) {
    this.base = config.sandbox ? "https://sandbox-api.paddle.com" : "https://api.paddle.com";
  }

  private call(method: "POST" | "PATCH", path: string, body: unknown): Promise<Record<string, any>> {
    return providerRequest("Paddle", `${this.base}${path}`, {
      method,
      headers: { authorization: `Bearer ${this.config.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  /**
   * Starts a transaction and returns the page that opens it: the checkout page plus ?_ptxn=<id>,
   * which Paddle.js picks up. The customer comes back through that page, so returnUrl is not sent.
   */
  async createCheckout(input: CheckoutInput): Promise<CheckoutResult> {
    const { data } = await this.call("POST", "/transactions", {
      items: [{ price_id: input.planRef, quantity: 1 }],
      collection_mode: "automatic",
      custom_data: { account_id: input.accountId, product: input.product, plan: input.plan },
      ...(this.config.checkoutUrl ? { checkout: { url: this.config.checkoutUrl } } : {}),
    });
    return { subscriptionId: data.id, url: data.checkout?.url };
  }

  /** Cancels at the end of the paid period, so the customer keeps what they paid for. */
  async cancel(subscriptionId: string): Promise<Date | void> {
    const { data } = await this.call("POST", `/subscriptions/${encodeURIComponent(subscriptionId)}/cancel`, {
      effective_from: "next_billing_period",
    });
    const at = data?.scheduled_change?.action === "cancel" ? data.scheduled_change.effective_at : undefined;
    return typeof at === "string" ? new Date(at) : undefined;
  }

  /** Switches the price now and charges or credits the difference for the rest of the period. */
  async changePlan(subscriptionId: string, planRef: string): Promise<void> {
    await this.call("PATCH", `/subscriptions/${encodeURIComponent(subscriptionId)}`, {
      items: [{ price_id: planRef, quantity: 1 }],
      proration_billing_mode: "prorated_immediately",
    });
  }

  parseWebhook(rawBody: string, headers: Headers): BillingEvent {
    const parts = new Map(
      header(headers, "paddle-signature")
        .split(";")
        .map((part) => part.split("=", 2) as [string, string]),
    );
    const timestamp = parts.get("ts") ?? "";
    const expected = hmacHex(this.config.webhookSecret, `${timestamp}:${rawBody}`);
    if (!timestamp || !sameSignature(expected, parts.get("h1") ?? "")) throw invalidSignature("Paddle");
    const age = Math.abs(Date.now() / 1000 - Number(timestamp));
    if (!(age <= (this.config.toleranceSeconds ?? 300))) throw invalidSignature("Paddle");

    const body = parseJson(rawBody);
    const data = body.data ?? {};
    const event: BillingEvent = { id: body.event_id, type: "ignored", metadata: metadataOf(data.custom_data), raw: body };
    const when = (value: unknown) => (typeof value === "string" ? new Date(value) : undefined);

    const planRef = typeof data.items?.[0]?.price?.id === "string" ? data.items[0].price.id : undefined;

    switch (body.event_type) {
      // The subscription as Paddle now holds it. Quiet: the first payment below is what the customer hears about.
      case "subscription.created":
      case "subscription.activated":
      case "subscription.updated":
        if (data.status !== "active" && data.status !== "trialing") break;
        event.type = "subscription_updated";
        event.subscriptionId = data.id;
        event.startedAs = typeof data.transaction_id === "string" ? data.transaction_id : undefined;
        event.planRef = planRef;
        event.periodEnd = when(data.current_billing_period?.ends_at);
        event.endsAt = data.scheduled_change?.action === "cancel" ? (when(data.scheduled_change.effective_at) ?? null) : null;
        break;
      case "transaction.completed":
      case "transaction.payment_failed": {
        if (!data.subscription_id) break;
        const renewal = typeof data.origin === "string" && data.origin.startsWith("subscription_");
        event.type = body.event_type === "transaction.payment_failed" ? "payment_failed" : renewal ? "payment_succeeded" : "subscription_active";
        event.subscriptionId = data.subscription_id;
        event.startedAs = data.id;
        if (body.event_type === "transaction.completed") event.planRef = planRef;
        event.periodEnd = when(data.billing_period?.ends_at);
        if (data.details?.totals?.grand_total !== undefined) event.amountCents = Number(data.details.totals.grand_total);
        event.currency = data.currency_code;
        break;
      }
      case "subscription.canceled":
        event.type = "subscription_cancelled";
        event.subscriptionId = data.id;
        break;
    }
    return event;
  }
}
