import { createHmac } from "node:crypto";
import type { FastifyInstance } from "fastify";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  ApiError,
  coreMigrations,
  createDb,
  DevIdentity,
  LogMailer,
  migrate,
  PaddleBilling,
  RazorpayBilling,
  recordUsage,
  registerProduct,
  setProviderRef,
  StripeBilling,
  verifyApiKey,
  type BillingEvent,
  type BillingProvider,
  type CheckoutInput,
  type Db,
  type Identity,
  type IdentityProvider,
  type SignInMethod,
} from "@speccore/core";
import { buildPlatform } from "../src/server";

const ADMIN_URL = process.env.TEST_ADMIN_DATABASE_URL ?? "postgres:///postgres?host=/tmp";
const TEST_URL = process.env.TEST_PLATFORM_DATABASE_URL ?? "postgres:///platform_test?host=/tmp";
const ORIGIN = "http://localhost:3230";
const CALLBACK = `${ORIGIN}/auth/callback`;

/** A stand-in payment provider: the "webhook" body is the event itself, signed with a fixed header. */
class FakeBilling implements BillingProvider {
  readonly name = "fake";
  checkouts: CheckoutInput[] = [];
  cancelled: string[] = [];
  async createCheckout(input: CheckoutInput) {
    this.checkouts.push(input);
    return { subscriptionId: `sub_${this.checkouts.length}`, url: `https://pay.example/${this.checkouts.length}` };
  }
  /** Set to make cancelling run to the end of the paid period, as Paddle does. */
  endsAt?: Date;
  changed: Array<[string, string]> = [];
  async cancel(id: string) {
    this.cancelled.push(id);
    return this.endsAt;
  }
  async changePlan(id: string, planRef: string) {
    this.changed.push([id, planRef]);
  }
  parseWebhook(rawBody: string, headers: Record<string, unknown>): BillingEvent {
    if (headers["x-fake-signature"] !== "good") throw new ApiError(400, "invalid_signature", "Bad signature.");
    const body = JSON.parse(rawBody);
    const endsAt = body.endsAt === undefined ? undefined : body.endsAt === null ? null : new Date(body.endsAt);
    return { ...body, periodEnd: body.periodEnd ? new Date(body.periodEnd) : undefined, endsAt, raw: body };
  }
}

let db: Db;
let app: FastifyInstance;
let billing: FakeBilling;
const mailer = new LogMailer();
const identity = new DevIdentity("http://localhost:8788");

async function signIn(email: string, product?: string): Promise<string> {
  const res = await app.inject({
    method: "POST",
    url: "/v1/auth/exchange",
    payload: { code: identity.codeFor(email), redirect_uri: CALLBACK, product },
  });
  expect(res.statusCode).toBe(200);
  return res.json().token as string;
}

const call = (method: "GET" | "POST" | "DELETE", url: string, token?: string, payload?: unknown) =>
  app.inject({ method, url, payload: payload as object, headers: token ? { authorization: `Bearer ${token}` } : {} });

const webhook = (event: Record<string, unknown>, signature = "good") =>
  app.inject({ method: "POST", url: "/v1/webhooks/fake", payload: event, headers: { "x-fake-signature": signature } });

beforeAll(async () => {
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  const name = new URL(TEST_URL).pathname.slice(1);
  const exists = await admin.query("select 1 from pg_database where datname = $1", [name]);
  if (!exists.rowCount) await admin.query(`create database "${name}"`);
  await admin.end();

  db = createDb(TEST_URL);
  await db.query("drop schema public cascade; create schema public;");
  await migrate(db, [coreMigrations]);
  billing = new FakeBilling();
  app = await buildPlatform({
    db,
    identity,
    billing,
    mailer,
    operatorEmails: ["owner@example.com"],
    allowedOrigins: [ORIGIN],
  });
});

afterAll(async () => {
  await app?.close();
  await db?.end();
});

beforeEach(async () => {
  await db.query("truncate accounts, products, billing_events, emails cascade");
  await registerProduct(db, {
    id: "docs",
    name: "Docs",
    unit: "pages",
    plans: [
      { name: "free", included: 100, daily: 25, overage: false },
      { name: "pro", included: 1000, overage: true, priceCents: 2000, currency: "USD" },
      { name: "scale", included: 6000, overage: true, priceCents: 9000, currency: "USD" },
    ],
  });
  await registerProduct(db, { id: "mail", name: "Mail", unit: "emails", plans: [{ name: "free", included: 50, overage: false }] });
  await setProviderRef(db, "docs", "pro", "fake", "plan_pro");
  billing.checkouts = [];
  billing.cancelled = [];
  billing.changed = [];
  billing.endsAt = undefined;
  mailer.sent = [];
});

describe("sign-in", () => {
  it("gives a sign-in address only for an allowed redirect", async () => {
    const ok = await call("GET", `/v1/auth/url?redirect_uri=${encodeURIComponent(CALLBACK)}&state=abc`);
    expect(ok.json().url).toContain("state=abc");
    const bad = await call("GET", `/v1/auth/url?redirect_uri=${encodeURIComponent("https://evil.example/cb")}&state=abc`);
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe("redirect_not_allowed");
  });

  it("creates the account once, joins the product and starts a session", async () => {
    const first = await signIn("dev@example.com", "docs");
    const second = await signIn("dev@example.com", "docs");
    expect((await db.query("select count(*)::int as n from accounts")).rows[0].n).toBe(1);

    const me = await call("GET", "/v1/me", second);
    expect(me.json().account).toMatchObject({ email: "dev@example.com", role: "customer" });
    expect(me.json().subscriptions).toEqual([expect.objectContaining({ product: "docs", plan: "free" })]);

    await call("POST", "/v1/auth/logout", first);
    expect((await call("GET", "/v1/me", first)).statusCode).toBe(401);
    expect((await call("GET", "/v1/me", second)).statusCode).toBe(200);
  });

  it("offers no sign-in of its own unless the provider says so", async () => {
    expect((await call("GET", "/v1/auth/methods")).json()).toEqual({ methods: [] });
    expect((await call("POST", "/v1/auth/code", undefined, { email: "a@example.com" })).statusCode).toBe(404);
    expect((await call("POST", "/v1/auth/password", undefined, { email: "a@example.com", password: "x" })).statusCode).toBe(404);
    const direct = await call("GET", `/v1/auth/url?redirect_uri=${encodeURIComponent(CALLBACK)}&state=abc&method=google`);
    expect(direct.statusCode).toBe(404);
  });

  it("signs in with an emailed code or a password on the product's own page", async () => {
    /** A stand-in provider: the code is always 123456 and the password is always "correct horse". */
    class OwnPage implements IdentityProvider {
      readonly name = "own";
      readonly methods: SignInMethod[] = ["google", "code", "password"];
      sent: string[] = [];
      private who = (email: string): Identity => ({ subject: email, email, emailVerified: true });
      async authorizeUrl(input: { state: string; method?: string }) {
        return `https://id.example/authorize?state=${input.state}&via=${input.method ?? "hosted"}`;
      }
      async exchange(): Promise<Identity> {
        throw new ApiError(401, "sign_in_failed", "No.");
      }
      async sendCode(input: { email: string }) {
        this.sent.push(input.email);
      }
      async verifyCode(input: { email: string; code: string }) {
        if (input.code !== "123456") throw new ApiError(401, "wrong_code", "Wrong code.");
        return this.who(input.email);
      }
      async verifyPassword(input: { email: string; password: string }) {
        if (input.password !== "correct horse") throw new ApiError(401, "wrong_password", "Wrong.");
        return this.who(input.email);
      }
    }
    const own = new OwnPage();
    const site = await buildPlatform({ db, identity: own, billing, mailer, operatorEmails: [], allowedOrigins: [ORIGIN] });
    const post = (url: string, payload: object) => site.inject({ method: "POST", url, payload });
    try {
      expect((await site.inject({ method: "GET", url: "/v1/auth/methods" })).json().methods).toEqual(["google", "code", "password"]);
      const url = `/v1/auth/url?redirect_uri=${encodeURIComponent(CALLBACK)}&state=abc`;
      expect((await site.inject({ method: "GET", url: `${url}&method=google` })).json().url).toContain("via=google");
      expect((await site.inject({ method: "GET", url: `${url}&method=github` })).statusCode).toBe(404);

      expect((await post("/v1/auth/code", { email: "not-an-email" })).statusCode).toBe(400);
      expect((await post("/v1/auth/code", { email: "New@Example.com", product: "docs" })).json()).toEqual({ sent: true });
      expect(own.sent).toEqual(["new@example.com"]);

      const wrong = await post("/v1/auth/code/verify", { email: "new@example.com", code: "000000", product: "docs" });
      expect(wrong.statusCode).toBe(401);
      const right = await post("/v1/auth/code/verify", { email: "new@example.com", code: "123 456", product: "docs" });
      expect(right.statusCode).toBe(200);
      const me = await site.inject({ method: "GET", url: "/v1/me", headers: { authorization: `Bearer ${right.json().token}` } });
      expect(me.json().subscriptions).toEqual([expect.objectContaining({ product: "docs", plan: "free" })]);

      expect((await post("/v1/auth/password", { email: "new@example.com", password: "nope" })).statusCode).toBe(401);
      expect((await post("/v1/auth/password", { email: "new@example.com", password: "correct horse" })).json().account.email).toBe("new@example.com");
      expect((await db.query("select count(*)::int as n from accounts")).rows[0].n).toBe(1);

      // Guessing is cut off: ten tries in fifteen minutes for one address.
      let last = 0;
      for (let i = 0; i < 10; i++) last = (await post("/v1/auth/password", { email: "guess@example.com", password: "nope" })).statusCode;
      expect(last).toBe(401);
      expect((await post("/v1/auth/password", { email: "guess@example.com", password: "correct horse" })).statusCode).toBe(429);
    } finally {
      await site.close();
    }
  });

  it("rejects a forged sign-in code and an unknown session", async () => {
    const forged = await call("POST", "/v1/auth/exchange", undefined, { code: "abc.def", redirect_uri: CALLBACK });
    expect(forged.statusCode).toBe(401);
    expect((await call("GET", "/v1/me", "sess_nope")).statusCode).toBe(401);
    expect((await call("GET", "/v1/me")).statusCode).toBe(401);
  });
});

describe("API keys per product", () => {
  it("creates a key that works only for its own product, and revokes it", async () => {
    const token = await signIn("dev@example.com", "docs");
    const created = await call("POST", "/v1/products/docs/keys", token, { name: "laptop" });
    expect(created.statusCode).toBe(201);
    const { key, id } = created.json();

    expect(await verifyApiKey(db, key, "docs")).toMatchObject({ email: "dev@example.com", plan: "free" });
    expect(await verifyApiKey(db, key, "mail")).toBeNull();

    const listed = await call("GET", "/v1/products/docs/keys", token);
    expect(listed.json().keys).toEqual([expect.objectContaining({ id, name: "laptop" })]);
    expect(JSON.stringify(listed.json())).not.toContain(key);

    const other = await signIn("other@example.com");
    expect((await call("DELETE", `/v1/keys/${id}`, other)).statusCode).toBe(404);
    expect((await call("DELETE", `/v1/keys/${id}`, token)).statusCode).toBe(200);
    expect(await verifyApiKey(db, key, "docs")).toBeNull();
  });

  it("uses the product's key prefix, expires keys on request and limits how many are active", async () => {
    await registerProduct(db, { id: "mail", name: "Mail", unit: "emails", keyPrefix: "ml", plans: [{ name: "free", included: 50, overage: false }] });
    const token = await signIn("dev@example.com", "mail");

    const expiring = (await call("POST", "/v1/products/mail/keys", token, { name: "ci", expires_in_days: 30 })).json();
    expect(expiring.key).toMatch(/^ml_live_[\w-]{32}$/);
    expect(expiring.prefix).toBe(expiring.key.slice(0, 12)); // the prefix plus four characters
    expect(new Date(expiring.expires_at).getTime()).toBeGreaterThan(Date.now() + 29 * 86400e3);
    expect(await verifyApiKey(db, expiring.key, "mail")).not.toBeNull();
    await db.query("update api_keys set expires_at = now() - interval '1 minute' where id = $1", [expiring.id]);
    expect(await verifyApiKey(db, expiring.key, "mail")).toBeNull();

    expect((await call("POST", "/v1/products/mail/keys", token, { expires_in_days: 0 })).statusCode).toBe(400);
    expect((await call("POST", "/v1/products/mail/keys", token, { expires_in_days: 1.5 })).statusCode).toBe(400);

    // The expired key no longer counts towards the limit of ten.
    for (let i = 0; i < 10; i++) expect((await call("POST", "/v1/products/mail/keys", token, { name: `k${i}` })).statusCode).toBe(201);
    const eleventh = await call("POST", "/v1/products/mail/keys", token, { name: "one too many" });
    expect(eleventh.statusCode).toBe(409);
    expect(eleventh.json().error.code).toBe("key_limit_reached");
  });

  it("lets an operator revoke a customer's key and tells the customer", async () => {
    const token = await signIn("dev@example.com", "docs");
    const { key, id } = (await call("POST", "/v1/products/docs/keys", token, { name: "leaked" })).json();
    expect((await call("DELETE", `/v1/admin/keys/${id}`, token)).statusCode).toBe(403);

    const owner = await signIn("owner@example.com");
    expect((await call("DELETE", `/v1/admin/keys/${id}`, owner)).json()).toMatchObject({ revoked: true });
    expect(await verifyApiKey(db, key, "docs")).toBeNull();
    expect(mailer.sent.at(-1)).toMatchObject({ to: "dev@example.com", subject: "One of your Docs API keys was revoked by our team" });
    expect((await call("DELETE", `/v1/admin/keys/${id}`, owner)).statusCode).toBe(404);
  });

  it("answers 404 for a product that does not exist", async () => {
    const token = await signIn("dev@example.com");
    const res = await call("POST", "/v1/products/nope/keys", token, {});
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe("unknown_product");
  });
});

describe("billing", () => {
  async function checkout(token: string, plan = "pro") {
    return call("POST", "/v1/products/docs/checkout", token, { plan, return_url: `${ORIGIN}/billing` });
  }

  it("keeps the free plan until the provider confirms payment, then switches", async () => {
    const token = await signIn("dev@example.com", "docs");
    const res = await checkout(token);
    expect(res.json()).toEqual({ checkout_url: "https://pay.example/1" });
    expect(billing.checkouts[0]).toMatchObject({ email: "dev@example.com", product: "docs", plan: "pro", planRef: "plan_pro" });

    const before = await call("GET", "/v1/products/docs/subscription", token);
    expect(before.json().plan).toBe("free");

    const event = { id: "evt_1", type: "subscription_active", subscriptionId: "sub_1", periodEnd: "2027-01-07T00:00:00Z", amountCents: 2000, currency: "USD" };
    expect((await webhook(event)).json()).toEqual({ received: true, duplicate: false });
    const after = await call("GET", "/v1/products/docs/subscription", token);
    expect(after.json()).toMatchObject({ plan: "pro", status: "active", limits: { included: 1000, overage: true } });

    expect(mailer.sent.slice(1)).toEqual([
      expect.objectContaining({ to: "dev@example.com", subject: "You are on the pro plan of Docs", text: expect.stringContaining("$20.00"), fromName: "Docs" }),
    ]);

    // Providers redeliver; the second copy must change nothing and send no second email.
    expect((await webhook(event)).json()).toEqual({ received: true, duplicate: true });
    expect(mailer.sent).toHaveLength(2); // the welcome email and the plan email
    expect((await db.query("select count(*)::int as n from billing_events")).rows[0].n).toBe(1);
  });

  it("finds the subscription by account and product when the provider issues a new id", async () => {
    const token = await signIn("dev@example.com", "docs");
    await checkout(token);
    const accountId = (await call("GET", "/v1/me", token)).json().account.id;
    await webhook({ id: "evt_1", type: "subscription_active", subscriptionId: "sub_real", metadata: { account_id: accountId, product: "docs", plan: "pro" } });
    const row = (await db.query("select plan, provider_subscription_id from subscriptions")).rows[0];
    expect(row).toEqual({ plan: "pro", provider_subscription_id: "sub_real" });
  });

  it("marks a failed renewal as past due and returns to free when cancelled", async () => {
    const token = await signIn("dev@example.com", "docs");
    await checkout(token);
    await webhook({ id: "evt_1", type: "subscription_active", subscriptionId: "sub_1" });

    await webhook({ id: "evt_2", type: "payment_failed", subscriptionId: "sub_1" });
    expect(mailer.sent.at(-1)?.subject).toBe("Docs: your payment did not go through");
    expect((await call("GET", "/v1/products/docs/subscription", token)).json()).toMatchObject({ plan: "pro", status: "past_due" });

    await webhook({ id: "evt_3", type: "payment_succeeded", subscriptionId: "sub_1", amountCents: 2000, currency: "USD" });
    expect((await call("GET", "/v1/products/docs/subscription", token)).json()).toMatchObject({ plan: "pro", status: "active" });

    expect((await call("POST", "/v1/products/docs/cancel", token)).statusCode).toBe(200);
    expect(billing.cancelled).toEqual(["sub_1"]);
    await webhook({ id: "evt_4", type: "subscription_cancelled", subscriptionId: "sub_1" });
    expect((await call("GET", "/v1/products/docs/subscription", token)).json()).toMatchObject({ plan: "free", status: "cancelled" });
  });

  it("takes the plan from the price being billed and finds the subscription by the id the checkout started with", async () => {
    const token = await signIn("dev@example.com", "docs");
    await checkout(token); // started as sub_1 at the stand-in provider
    await setProviderRef(db, "docs", "scale", "fake", "plan_scale");
    // The provider gives the subscription its own id and reports the price, with nothing else to go on.
    await webhook({ id: "evt_1", type: "subscription_updated", subscriptionId: "sub_real", startedAs: "sub_1", planRef: "plan_scale", endsAt: null });
    expect((await db.query("select plan, provider_subscription_id, cancel_at from subscriptions")).rows[0]).toEqual({
      plan: "scale",
      provider_subscription_id: "sub_real",
      cancel_at: null,
    });
    expect(mailer.sent.map((m) => m.subject).filter((subject) => /plan|payment/.test(subject))).toEqual([]); // a quiet event
  });

  it("moves a running subscription to another plan without a second checkout", async () => {
    const token = await signIn("dev@example.com", "docs");
    await checkout(token);
    await webhook({ id: "evt_1", type: "subscription_active", subscriptionId: "sub_1" });
    await setProviderRef(db, "docs", "scale", "fake", "plan_scale");

    const res = await checkout(token, "scale");
    expect(res.json()).toEqual({ checkout_url: `${ORIGIN}/billing` });
    expect(billing.changed).toEqual([["sub_1", "plan_scale"]]);
    expect(billing.checkouts).toHaveLength(1);
    expect((await call("GET", "/v1/products/docs/subscription", token)).json()).toMatchObject({ plan: "scale", status: "active" });
  });

  it("keeps a cancelled plan until the paid period ends, and says which plans can be bought", async () => {
    const token = await signIn("dev@example.com", "docs");
    expect((await call("GET", "/v1/products/docs/subscription", token)).json().billing).toEqual({ provider: "fake", plans: ["pro"] });
    await checkout(token);
    await webhook({ id: "evt_1", type: "subscription_active", subscriptionId: "sub_1", periodEnd: "2027-01-07T00:00:00Z" });

    billing.endsAt = new Date("2027-01-07T00:00:00Z");
    const cancelled = await call("POST", "/v1/products/docs/cancel", token);
    expect(cancelled.json()).toEqual({ cancelling: true, ends_at: "2027-01-07T00:00:00.000Z" });
    const during = (await call("GET", "/v1/products/docs/subscription", token)).json();
    expect(during).toMatchObject({ plan: "pro", status: "active" });
    expect(new Date(during.cancel_at).toISOString()).toBe("2027-01-07T00:00:00.000Z");

    await webhook({ id: "evt_2", type: "subscription_cancelled", subscriptionId: "sub_1" });
    expect((await call("GET", "/v1/products/docs/subscription", token)).json()).toMatchObject({ plan: "free", cancel_at: null });
  });

  it("refuses an unsigned webhook, a free plan and a plan the provider does not have", async () => {
    const token = await signIn("dev@example.com", "docs");
    expect((await webhook({ id: "evt_1", type: "subscription_active" }, "bad")).statusCode).toBe(400);
    expect((await checkout(token, "free")).json().error.code).toBe("plan_is_free");
    expect((await checkout(token, "enterprise")).json().error.code).toBe("unknown_plan");
    await db.query("update plans set provider_refs = '{}' where product = 'docs'");
    expect((await checkout(token)).json().error.code).toBe("plan_not_configured");
    const elsewhere = await call("POST", "/v1/products/docs/checkout", token, { plan: "pro", return_url: "https://evil.example" });
    expect(elsewhere.json().error.code).toBe("redirect_not_allowed");
  });
});

describe("operator console", () => {
  it("is closed to customers and open to operators", async () => {
    const customer = await signIn("dev@example.com", "docs");
    expect((await call("GET", "/v1/admin/overview", customer)).statusCode).toBe(403);
    expect((await call("GET", "/v1/admin/overview")).statusCode).toBe(401);
    const owner = await signIn("owner@example.com");
    expect((await call("GET", "/v1/admin/overview", owner)).statusCode).toBe(200);
  });

  it("reports products, customers, usage and revenue", async () => {
    const customer = await signIn("dev@example.com", "docs");
    const accountId = (await call("GET", "/v1/me", customer)).json().account.id;
    await recordUsage(db, { accountId, product: "docs", units: 40 });
    await call("POST", "/v1/products/docs/checkout", customer, { plan: "pro", return_url: ORIGIN });
    await webhook({ id: "evt_1", type: "subscription_active", subscriptionId: "sub_1", amountCents: 2000, currency: "USD" });

    const owner = await signIn("owner@example.com");
    const overview = (await call("GET", "/v1/admin/overview", owner)).json();
    expect(overview).toMatchObject({ accounts: 2, products: 2, paying: 1, mrr: { USD: 2000 } });
    expect(overview.usage).toHaveLength(30);
    expect(overview.usage.at(-1).units).toBe(40);
    expect(overview.events[0]).toMatchObject({ type: "subscription_active", email: "dev@example.com", amount_cents: 2000 });

    const product = (await call("GET", "/v1/admin/products/docs", owner)).json();
    expect(product).toMatchObject({ customers: 1, paying: 1, units_30d: 40 });
    expect(product.plans.find((p: { name: string }) => p.name === "pro").customers).toBe(1);

    const customers = (await call("GET", "/v1/admin/customers?search=dev", owner)).json();
    expect(customers.total).toBe(1);
    expect(customers.customers[0]).toMatchObject({ email: "dev@example.com", units_30d: 40 });

    const detail = (await call("GET", `/v1/admin/customers/${accountId}`, owner)).json();
    expect(detail.subscriptions[0]).toMatchObject({ product: "docs", plan: "pro", usage: { month: 40, day: 40 } });

    const settings = (await call("GET", "/v1/admin/settings", owner)).json();
    expect(settings.billing).toMatchObject({ provider: "fake", plans: [{ product: "docs", plan: "pro", ready: true }, { product: "docs", plan: "scale", ready: false }] });
  });

  it("lets an operator set a customer's plan without a payment", async () => {
    const customer = await signIn("dev@example.com", "docs");
    const accountId = (await call("GET", "/v1/me", customer)).json().account.id;
    const owner = await signIn("owner@example.com");
    const res = await call("POST", `/v1/admin/customers/${accountId}/plan`, owner, { product: "docs", plan: "pro" });
    expect(res.statusCode).toBe(200);
    expect((await call("GET", "/v1/products/docs/subscription", customer)).json().plan).toBe("pro");
  });
});

describe("emails", () => {
  it("welcomes a person once per product and warns when a key is created", async () => {
    const token = await signIn("dev@example.com", "docs");
    await signIn("dev@example.com", "docs");
    expect(mailer.sent.map((e) => e.subject)).toEqual(["Welcome to Docs"]);
    expect(mailer.sent[0]!.html).toContain("Welcome to Docs");

    await call("POST", "/v1/products/docs/keys", token, { name: 'ci "server" <b>' });
    const notice = mailer.sent.at(-1)!;
    expect(notice.subject).toBe("A new Docs API key was created");
    expect(notice.text).toContain("sk_live_");
    expect(notice.html).toContain("&lt;b&gt;"); // names are escaped, never trusted as markup
    expect(notice.html).not.toContain("<b>");
  });

  it("records what was sent, shows it to operators and sends a test on request", async () => {
    await signIn("dev@example.com", "docs");
    const owner = await signIn("owner@example.com");
    const test = await call("POST", "/v1/admin/emails/test", owner);
    expect(test.json()).toEqual({ sent: true, to: "owner@example.com", provider: "log" });

    const { emails } = (await call("GET", "/v1/admin/emails", owner)).json();
    expect(emails.map((e: { kind: string }) => e.kind)).toEqual(["test", "welcome"]);
    expect(emails[1]).toMatchObject({ recipient: "dev@example.com", product: "docs", status: "sent", provider: "log" });
    expect((await call("GET", "/v1/admin/emails", await signIn("dev@example.com"))).statusCode).toBe(403);
  });

  it("records a failed delivery without failing the request that caused it", async () => {
    const send = mailer.send.bind(mailer);
    mailer.send = async () => {
      throw new Error("mailbox on fire");
    };
    try {
      const token = await signIn("dev@example.com", "docs"); // still signs in
      expect((await call("GET", "/v1/me", token)).statusCode).toBe(200);
      const owner = await signIn("owner@example.com");
      const failed = await call("POST", "/v1/admin/emails/test", owner);
      expect(failed.statusCode).toBe(502);
      expect(failed.json().error.message).toContain("mailbox on fire");
    } finally {
      mailer.send = send;
    }
    const rows = await db.query("select kind, status, error from emails order by id");
    expect(rows.rows).toEqual([
      { kind: "welcome", status: "failed", error: "mailbox on fire" },
      { kind: "test", status: "failed", error: "mailbox on fire" },
    ]);
  });
});

describe("payment provider adapters", () => {
  const hmac = (secret: string, payload: string) => createHmac("sha256", secret).update(payload).digest("hex");
  const now = () => Math.floor(Date.now() / 1000);

  it("Razorpay: verifies the signature and translates subscription events", () => {
    const razorpay = new RazorpayBilling({ keyId: "k", keySecret: "s", webhookSecret: "whsec" });
    const body = JSON.stringify({
      event: "subscription.charged",
      payload: {
        subscription: { entity: { id: "sub_9", current_end: 1800000000, notes: { account_id: "acc_1", product: "docs", plan: "pro" } } },
        payment: { entity: { amount: 170000, currency: "INR" } },
      },
    });
    const event = razorpay.parseWebhook(body, { "x-razorpay-signature": hmac("whsec", body), "x-razorpay-event-id": "evt_9" });
    expect(event).toMatchObject({
      id: "evt_9",
      type: "payment_succeeded",
      subscriptionId: "sub_9",
      amountCents: 170000,
      currency: "INR",
      metadata: { account_id: "acc_1", product: "docs", plan: "pro" },
    });
    expect(event.periodEnd?.getTime()).toBe(1800000000000);
    expect(() => razorpay.parseWebhook(body, { "x-razorpay-signature": hmac("wrong", body) })).toThrow(ApiError);
    expect(() => razorpay.parseWebhook(body + " ", { "x-razorpay-signature": hmac("whsec", body) })).toThrow(ApiError);
  });

  it("Stripe: verifies the signature and timestamp and translates checkout and invoice events", () => {
    const stripe = new StripeBilling({ secretKey: "sk", webhookSecret: "whsec" });
    const sign = (body: string, t = now()) => ({ "stripe-signature": `t=${t},v1=${hmac("whsec", `${t}.${body}`)}` });

    const completed = JSON.stringify({
      id: "evt_1",
      type: "checkout.session.completed",
      data: { object: { mode: "subscription", subscription: "sub_1", amount_total: 2000, currency: "usd", metadata: { account_id: "acc_1", product: "docs", plan: "pro" } } },
    });
    expect(stripe.parseWebhook(completed, sign(completed))).toMatchObject({
      id: "evt_1",
      type: "subscription_active",
      subscriptionId: "sub_1",
      amountCents: 2000,
      currency: "USD",
      metadata: { plan: "pro" },
    });

    const failed = JSON.stringify({ id: "evt_2", type: "invoice.payment_failed", data: { object: { subscription: "sub_1", amount_due: 2000, currency: "usd" } } });
    expect(stripe.parseWebhook(failed, sign(failed))).toMatchObject({ type: "payment_failed", subscriptionId: "sub_1" });

    const deleted = JSON.stringify({ id: "evt_3", type: "customer.subscription.deleted", data: { object: { id: "sub_1" } } });
    expect(stripe.parseWebhook(deleted, sign(deleted))).toMatchObject({ type: "subscription_cancelled", subscriptionId: "sub_1" });

    expect(() => stripe.parseWebhook(completed, sign(completed, now() - 3600))).toThrow(ApiError); // replayed
    expect(() => stripe.parseWebhook(completed, { "stripe-signature": `t=${now()},v1=00` })).toThrow(ApiError);
    expect(() => stripe.parseWebhook(completed, {})).toThrow(ApiError);
  });

  it("Paddle: verifies the signature and translates subscription and transaction events", () => {
    const paddle = new PaddleBilling({ apiKey: "k", webhookSecret: "whsec", sandbox: true });
    const sign = (body: string, ts = now()) => ({ "paddle-signature": `ts=${ts};h1=${hmac("whsec", `${ts}:${body}`)}` });

    const activated = JSON.stringify({
      event_id: "evt_1",
      event_type: "subscription.created",
      data: {
        id: "sub_1",
        status: "active",
        transaction_id: "txn_1",
        items: [{ price: { id: "pri_pro" } }],
        custom_data: { account_id: "acc_1", product: "docs", plan: "pro" },
        current_billing_period: { ends_at: "2027-01-07T00:00:00Z" },
        scheduled_change: null,
      },
    });
    const event = paddle.parseWebhook(activated, sign(activated));
    expect(event).toMatchObject({ id: "evt_1", type: "subscription_updated", subscriptionId: "sub_1", startedAs: "txn_1", planRef: "pri_pro", endsAt: null, metadata: { product: "docs" } });
    expect(event.periodEnd?.toISOString()).toBe("2027-01-07T00:00:00.000Z");

    const ending = JSON.stringify({
      event_id: "evt_1b",
      event_type: "subscription.updated",
      data: { id: "sub_1", status: "active", items: [{ price: { id: "pri_pro" } }], scheduled_change: { action: "cancel", effective_at: "2027-01-07T00:00:00Z", resume_at: null } },
    });
    expect(paddle.parseWebhook(ending, sign(ending)).endsAt?.toISOString()).toBe("2027-01-07T00:00:00.000Z");

    const transaction = (id: string, origin: string) =>
      JSON.stringify({
        event_id: id,
        event_type: "transaction.completed",
        data: { id: "txn_1", origin, subscription_id: "sub_1", currency_code: "USD", items: [{ price: { id: "pri_pro" } }], details: { totals: { grand_total: "2000" } } },
      });
    const first = transaction("evt_2", "api");
    expect(paddle.parseWebhook(first, sign(first))).toMatchObject({ type: "subscription_active", amountCents: 2000, currency: "USD", startedAs: "txn_1", planRef: "pri_pro" });
    const renewal = transaction("evt_2b", "subscription_recurring");
    expect(paddle.parseWebhook(renewal, sign(renewal))).toMatchObject({ type: "payment_succeeded", amountCents: 2000 });

    const cancelled = JSON.stringify({ event_id: "evt_3", event_type: "subscription.canceled", data: { id: "sub_1" } });
    expect(paddle.parseWebhook(cancelled, sign(cancelled))).toMatchObject({ type: "subscription_cancelled" });

    expect(() => paddle.parseWebhook(activated, sign(activated, now() - 3600))).toThrow(ApiError);
    expect(() => paddle.parseWebhook(activated, { "paddle-signature": "ts=1;h1=00" })).toThrow(ApiError);
  });
});
