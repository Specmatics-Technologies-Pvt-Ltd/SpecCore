import { hmacHex, invalidSignature, parseJson, providerRequest, sameSignature } from "./http";
import { header, metadataOf, type BillingEvent, type BillingProvider, type CheckoutInput, type CheckoutResult, type Headers } from "./types";

export interface PaddleConfig {
  apiKey: string;
  webhookSecret: string;
  sandbox?: boolean;
  toleranceSeconds?: number;
}

/** Written from Paddle Billing's documentation. Not yet run against the live service. */
export class PaddleBilling implements BillingProvider {
  readonly name = "paddle";
  private readonly base: string;

  constructor(private readonly config: PaddleConfig) {
    this.base = config.sandbox ? "https://sandbox-api.paddle.com" : "https://api.paddle.com";
  }

  private call(path: string, body: unknown): Promise<Record<string, any>> {
    return providerRequest("Paddle", `${this.base}${path}`, {
      method: "POST",
      headers: { authorization: `Bearer ${this.config.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  /** Paddle opens its checkout on the default payment link set in the Paddle dashboard, so returnUrl is not sent. */
  async createCheckout(input: CheckoutInput): Promise<CheckoutResult> {
    const { data } = await this.call("/transactions", {
      items: [{ price_id: input.planRef, quantity: 1 }],
      collection_mode: "automatic",
      custom_data: { account_id: input.accountId, product: input.product, plan: input.plan },
    });
    return { subscriptionId: data.id, url: data.checkout?.url };
  }

  async cancel(subscriptionId: string): Promise<void> {
    await this.call(`/subscriptions/${encodeURIComponent(subscriptionId)}/cancel`, { effective_from: "immediately" });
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
    const periodEnd = (value: unknown) => (typeof value === "string" ? new Date(value) : undefined);

    switch (body.event_type) {
      case "subscription.activated":
        event.type = "subscription_active";
        event.subscriptionId = data.id;
        event.periodEnd = periodEnd(data.current_billing_period?.ends_at);
        break;
      case "transaction.completed":
      case "transaction.payment_failed":
        if (!data.subscription_id) break;
        event.type = body.event_type === "transaction.completed" ? "payment_succeeded" : "payment_failed";
        event.subscriptionId = data.subscription_id;
        event.periodEnd = periodEnd(data.billing_period?.ends_at);
        if (data.details?.totals?.grand_total !== undefined) event.amountCents = Number(data.details.totals.grand_total);
        event.currency = data.currency_code;
        break;
      case "subscription.canceled":
        event.type = "subscription_cancelled";
        event.subscriptionId = data.id;
        break;
    }
    return event;
  }
}
