import { hmacHex, invalidSignature, parseJson, providerRequest, sameSignature } from "./http";
import { header, metadataOf, type BillingEvent, type BillingProvider, type CheckoutInput, type CheckoutResult, type Headers } from "./types";

export interface StripeConfig {
  secretKey: string;
  webhookSecret: string;
  /** Seconds a webhook's timestamp may differ from now. Guards against replayed events. */
  toleranceSeconds?: number;
}

/** Written from Stripe's documentation. Not yet run against the live service. */
export class StripeBilling implements BillingProvider {
  readonly name = "stripe";

  constructor(private readonly config: StripeConfig) {}

  private call(method: string, path: string, form?: Record<string, string>): Promise<Record<string, any>> {
    return providerRequest("Stripe", `https://api.stripe.com/v1${path}`, {
      method,
      headers: {
        authorization: `Bearer ${this.config.secretKey}`,
        ...(form ? { "content-type": "application/x-www-form-urlencoded" } : {}),
      },
      body: form ? new URLSearchParams(form).toString() : undefined,
    });
  }

  async createCheckout(input: CheckoutInput): Promise<CheckoutResult> {
    const metadata = { account_id: input.accountId, product: input.product, plan: input.plan };
    const form: Record<string, string> = {
      mode: "subscription",
      "line_items[0][price]": input.planRef,
      "line_items[0][quantity]": "1",
      customer_email: input.email,
      success_url: input.returnUrl,
      cancel_url: input.returnUrl,
    };
    for (const [key, value] of Object.entries(metadata)) {
      form[`metadata[${key}]`] = value;
      form[`subscription_data[metadata][${key}]`] = value; // so renewals and cancellations carry it too
    }
    const session = await this.call("POST", "/checkout/sessions", form);
    return { subscriptionId: session.id, url: session.url };
  }

  async cancel(subscriptionId: string): Promise<void> {
    await this.call("DELETE", `/subscriptions/${encodeURIComponent(subscriptionId)}`);
  }

  parseWebhook(rawBody: string, headers: Headers): BillingEvent {
    const parts = new Map(
      header(headers, "stripe-signature")
        .split(",")
        .map((part) => part.split("=", 2) as [string, string]),
    );
    const timestamp = parts.get("t") ?? "";
    const expected = hmacHex(this.config.webhookSecret, `${timestamp}.${rawBody}`);
    if (!timestamp || !sameSignature(expected, parts.get("v1") ?? "")) throw invalidSignature("Stripe");
    const age = Math.abs(Date.now() / 1000 - Number(timestamp));
    if (!(age <= (this.config.toleranceSeconds ?? 300))) throw invalidSignature("Stripe");

    const body = parseJson(rawBody);
    const object = body.data?.object ?? {};
    const event: BillingEvent = { id: body.id, type: "ignored", raw: body };

    switch (body.type) {
      case "checkout.session.completed":
        if (object.mode !== "subscription") break;
        event.type = "subscription_active";
        event.subscriptionId = object.subscription;
        event.amountCents = object.amount_total;
        event.currency = object.currency?.toUpperCase();
        event.metadata = metadataOf(object.metadata);
        break;
      case "invoice.paid":
      case "invoice.payment_failed": {
        // Newer API versions moved the subscription under `parent`.
        const details = object.parent?.subscription_details ?? object.subscription_details;
        event.type = body.type === "invoice.paid" ? "payment_succeeded" : "payment_failed";
        event.subscriptionId = details?.subscription ?? object.subscription;
        event.amountCents = body.type === "invoice.paid" ? object.amount_paid : object.amount_due;
        event.currency = object.currency?.toUpperCase();
        event.metadata = metadataOf(details?.metadata);
        const end = object.lines?.data?.[0]?.period?.end;
        if (typeof end === "number") event.periodEnd = new Date(end * 1000);
        break;
      }
      case "customer.subscription.deleted":
        event.type = "subscription_cancelled";
        event.subscriptionId = object.id;
        event.metadata = metadataOf(object.metadata);
        break;
    }
    return event;
  }
}
