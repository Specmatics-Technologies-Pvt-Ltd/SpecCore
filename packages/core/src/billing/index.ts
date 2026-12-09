import { PaddleBilling } from "./paddle";
import { RazorpayBilling } from "./razorpay";
import { StripeBilling } from "./stripe";
import type { BillingProvider } from "./types";

export * from "./types";
export * from "./service";
export { RazorpayBilling, type RazorpayConfig } from "./razorpay";
export { StripeBilling, type StripeConfig } from "./stripe";
export { PaddleBilling, type PaddleConfig } from "./paddle";

type Env = Record<string, string | undefined>;

function need(env: Env, provider: string, names: string[]): string[] {
  const missing = names.filter((name) => !env[name]);
  if (missing.length) throw new Error(`BILLING_PROVIDER=${provider} needs ${missing.join(", ")} to be set.`);
  return names.map((name) => env[name]!);
}

/** Builds the billing adapter named by BILLING_PROVIDER, or returns null when billing is switched off. */
export function billingFromEnv(env: Env): BillingProvider | null {
  const provider = (env.BILLING_PROVIDER ?? "none").toLowerCase();
  switch (provider) {
    case "none":
      return null;
    case "razorpay": {
      const [keyId, keySecret, webhookSecret] = need(env, provider, ["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET"]);
      return new RazorpayBilling({ keyId: keyId!, keySecret: keySecret!, webhookSecret: webhookSecret! });
    }
    case "stripe": {
      const [secretKey, webhookSecret] = need(env, provider, ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET"]);
      return new StripeBilling({ secretKey: secretKey!, webhookSecret: webhookSecret! });
    }
    case "paddle": {
      const [apiKey, webhookSecret] = need(env, provider, ["PADDLE_API_KEY", "PADDLE_WEBHOOK_SECRET"]);
      return new PaddleBilling({ apiKey: apiKey!, webhookSecret: webhookSecret!, sandbox: env.PADDLE_SANDBOX === "true", checkoutUrl: env.PADDLE_CHECKOUT_URL || undefined });
    }
    default:
      throw new Error(`BILLING_PROVIDER must be razorpay, stripe, paddle or none (got "${provider}").`);
  }
}
