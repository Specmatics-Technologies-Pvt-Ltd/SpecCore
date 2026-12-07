import { hmacHex, invalidSignature, parseJson, providerRequest, sameSignature } from "./http";
import { header, metadataOf, type BillingEvent, type BillingEventType, type BillingProvider, type CheckoutInput, type CheckoutResult, type Headers } from "./types";

export interface RazorpayConfig {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
  /** Billing cycles before a subscription ends by itself. Razorpay requires a number. */
  totalCount?: number;
}

const EVENTS: Record<string, BillingEventType> = {
  "subscription.activated": "subscription_active",
  "subscription.charged": "payment_succeeded",
  "subscription.pending": "payment_failed",
  "subscription.halted": "subscription_cancelled",
  "subscription.cancelled": "subscription_cancelled",
  "subscription.completed": "subscription_cancelled",
};

export class RazorpayBilling implements BillingProvider {
  readonly name = "razorpay";
  private readonly auth: string;

  constructor(private readonly config: RazorpayConfig) {
    this.auth = `Basic ${Buffer.from(`${config.keyId}:${config.keySecret}`).toString("base64")}`;
  }

  private call(path: string, body: unknown): Promise<Record<string, any>> {
    return providerRequest("Razorpay", `https://api.razorpay.com/v1${path}`, {
      method: "POST",
      headers: { authorization: this.auth, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  async createCheckout(input: CheckoutInput): Promise<CheckoutResult> {
    const subscription = await this.call("/subscriptions", {
      plan_id: input.planRef,
      total_count: this.config.totalCount ?? 120,
      customer_notify: 1,
      notes: { account_id: input.accountId, product: input.product, plan: input.plan },
    });
    return { subscriptionId: subscription.id, url: subscription.short_url };
  }

  async cancel(subscriptionId: string): Promise<void> {
    await this.call(`/subscriptions/${encodeURIComponent(subscriptionId)}/cancel`, { cancel_at_cycle_end: 0 });
  }

  parseWebhook(rawBody: string, headers: Headers): BillingEvent {
    const expected = hmacHex(this.config.webhookSecret, rawBody);
    if (!sameSignature(expected, header(headers, "x-razorpay-signature"))) throw invalidSignature("Razorpay");

    const body = parseJson(rawBody);
    const subscription = body.payload?.subscription?.entity;
    const payment = body.payload?.payment?.entity;
    return {
      // Razorpay sends the same id again when it retries a delivery.
      id: header(headers, "x-razorpay-event-id") || hmacHex("event", rawBody),
      type: EVENTS[body.event as string] ?? "ignored",
      subscriptionId: subscription?.id,
      periodEnd: typeof subscription?.current_end === "number" ? new Date(subscription.current_end * 1000) : undefined,
      amountCents: typeof payment?.amount === "number" ? payment.amount : undefined,
      currency: payment?.currency,
      metadata: metadataOf(subscription?.notes),
      raw: body,
    };
  }
}
