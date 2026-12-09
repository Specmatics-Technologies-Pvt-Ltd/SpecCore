import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import {
  accountForIdentity,
  ApiError,
  applyBillingEvent,
  cancelSubscription,
  createApiKey,
  createSession,
  DevIdentity,
  endSession,
  errorBody,
  getAccount,
  getPlan,
  getSubscription,
  joinProduct,
  listApiKeys,
  listCustomers,
  listPlans,
  listSubscriptions,
  overview,
  productExists,
  productSummaries,
  recentBillingEvents,
  recentEmails,
  revokeApiKey,
  revokeApiKeyAsOperator,
  sendBillingEmail,
  sendKeyCreated,
  sendKeyRevokedByOperator,
  sendTestEmail,
  sendWelcome,
  setPlan,
  startCheckout,
  usageByDay,
  usageThisMonth,
  usageToday,
  verifySession,
  type Account,
  type BillingProvider,
  type Db,
  type Identity,
  type IdentityProvider,
  type SignInMethod,
  type Mailer,
} from "@speccore/core";

export interface PlatformDeps {
  db: Db;
  identity: IdentityProvider;
  /** Null when billing is switched off; checkout then answers with a clear error. */
  billing: BillingProvider | null;
  /** Null when email is switched off. */
  mailer?: Mailer | null;
  /** Emails that become operators when they sign in. */
  operatorEmails: string[];
  /** Origins that sign-in and checkout may send people back to, e.g. http://localhost:3230 */
  allowedOrigins: string[];
}

declare module "fastify" {
  interface FastifyRequest {
    user?: Account;
    sessionToken?: string;
    rawBody?: string;
  }
}

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export async function buildPlatform(deps: PlatformDeps, options: { logger?: boolean } = {}): Promise<FastifyInstance> {
  const { db, identity, billing } = deps;
  const mailer = deps.mailer ?? null;
  const app = Fastify({ logger: options.logger ?? false });

  // Webhook signatures are computed over the exact bytes sent, so keep them alongside the parsed body.
  app.addContentTypeParser("application/json", { parseAs: "string" }, (request, body, done) => {
    request.rawBody = body as string;
    if (!body) return done(null, {});
    try {
      done(null, JSON.parse(body as string));
    } catch {
      done(new ApiError(400, "bad_request", "The request body is not valid JSON."));
    }
  });
  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_request, body, done) => {
    done(null, Object.fromEntries(new URLSearchParams(body as string)));
  });

  app.setErrorHandler((err: Error & { statusCode?: number }, request, reply) => {
    if (err instanceof ApiError) return reply.status(err.status).send(errorBody(err.code, err.message));
    if (typeof err.statusCode === "number" && err.statusCode < 500) {
      return reply.status(err.statusCode).send(errorBody("bad_request", err.message));
    }
    request.log.error(err);
    return reply.status(500).send(errorBody("internal_error", "Something went wrong on our side."));
  });
  app.setNotFoundHandler((_request, reply) => reply.status(404).send(errorBody("not_found", "No such endpoint.")));

  function allowed(url: unknown, what: string): string {
    let origin = "";
    try {
      origin = new URL(String(url)).origin;
    } catch {
      // Falls through to the error below.
    }
    if (!origin || !deps.allowedOrigins.includes(origin)) {
      throw new ApiError(400, "redirect_not_allowed", `${what} must be on one of the allowed origins (ALLOWED_ORIGINS).`);
    }
    return String(url);
  }

  function text(value: unknown, name: string): string {
    if (typeof value !== "string" || !value.trim()) throw new ApiError(400, "bad_request", `"${name}" is required.`);
    return value.trim();
  }

  async function product(id: string): Promise<string> {
    if (!(await productExists(db, id))) throw new ApiError(404, "unknown_product", `There is no product "${id}".`);
    return id;
  }

  async function signedIn(request: FastifyRequest): Promise<void> {
    const value = request.headers.authorization ?? "";
    const token = value.startsWith("Bearer ") ? value.slice(7).trim() : "";
    const account = token ? await verifySession(db, token) : null;
    if (!account) throw new ApiError(401, "unauthorized", "Sign in to continue.");
    request.user = account;
    request.sessionToken = token;
  }

  app.get("/health", async () => {
    await db.query("select 1");
    return { status: "ok" };
  });

  app.get("/", async () => ({
    name: "SpecCore Platform API",
    status: "ok",
    identity: identity.name,
    billing: billing?.name ?? "none",
  }));

  // ---- Sign-in -------------------------------------------------------------------------------

  /** Finds or creates the account, joins the product and starts a session. */
  async function startSession(who: Identity, joining: string | undefined) {
    const account = await accountForIdentity(db, identity.name, who, deps.operatorEmails);
    if (joining && (await joinProduct(db, account.id, joining))) await sendWelcome(db, mailer, account, joining);
    const session = await createSession(db, account.id, who.sessionRef);
    return { token: session.token, expires_at: session.expiresAt.toISOString(), account };
  }

  // Slows guessing of codes and passwords, and stops one address being flooded with codes.
  // Kept in memory: enough for one process, and the sign-in provider has limits of its own.
  const attempts = new Map<string, number[]>();
  function limit(kind: string, email: string, max: number, minutes: number): void {
    const key = `${kind}:${email}`;
    const since = Date.now() - minutes * 60_000;
    const recent = (attempts.get(key) ?? []).filter((at) => at > since);
    if (recent.length >= max) throw new ApiError(429, "too_many_attempts", `Too many attempts. Wait ${minutes} minutes and try again.`);
    recent.push(Date.now());
    attempts.set(key, recent);
    if (attempts.size > 10_000) for (const [k, times] of attempts) if (times.every((at) => at <= since)) attempts.delete(k);
  }

  function emailOf(value: unknown): string {
    const email = text(value, "email").toLowerCase();
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ApiError(400, "invalid_email", "Enter a valid email address.");
    return email;
  }

  function offers(method: SignInMethod): void {
    if (!identity.methods?.includes(method)) throw new ApiError(404, "not_offered", "This way of signing in is not switched on.");
  }

  // What a product may show on its own sign-in page. Empty: send the person to the hosted page.
  app.get("/v1/auth/methods", async () => ({ methods: identity.methods ?? [] }));

  app.get<{ Querystring: { redirect_uri?: string; state?: string; product?: string; method?: string } }>("/v1/auth/url", async (request) => {
    const redirectUri = allowed(request.query.redirect_uri, "redirect_uri");
    const state = text(request.query.state, "state");
    const method = request.query.method;
    if (method !== undefined) {
      if (method !== "google" && method !== "github") throw new ApiError(400, "bad_request", '"method" must be google or github.');
      offers(method);
    }
    return { url: await identity.authorizeUrl({ redirectUri, state, product: request.query.product, method }) };
  });

  app.post<{ Body: { code?: string; redirect_uri?: string; product?: string } }>("/v1/auth/exchange", async (request) => {
    const code = text(request.body?.code, "code");
    const redirectUri = allowed(request.body?.redirect_uri, "redirect_uri");
    const joining = request.body?.product ? await product(request.body.product) : undefined;
    return startSession(await identity.exchange({ code, redirectUri, product: joining }), joining);
  });

  app.post<{ Body: { email?: string; product?: string } }>("/v1/auth/code", async (request) => {
    offers("code");
    const email = emailOf(request.body?.email);
    const joining = request.body?.product ? await product(request.body.product) : undefined;
    limit("send", email, 5, 15);
    await identity.sendCode!({ email, product: joining });
    return { sent: true };
  });

  app.post<{ Body: { email?: string; code?: string; product?: string } }>("/v1/auth/code/verify", async (request) => {
    offers("code");
    const email = emailOf(request.body?.email);
    const code = text(request.body?.code, "code").replace(/\s+/g, "");
    const joining = request.body?.product ? await product(request.body.product) : undefined;
    limit("verify", email, 10, 15);
    return startSession(await identity.verifyCode!({ email, code, product: joining }), joining);
  });

  app.post<{ Body: { email?: string; password?: string; product?: string } }>("/v1/auth/password", async (request) => {
    offers("password");
    const email = emailOf(request.body?.email);
    const password = request.body?.password;
    if (typeof password !== "string" || !password) throw new ApiError(400, "bad_request", '"password" is required.');
    const joining = request.body?.product ? await product(request.body.product) : undefined;
    limit("password", email, 10, 15);
    return startSession(await identity.verifyPassword!({ email, password, product: joining }), joining);
  });

  if (identity instanceof DevIdentity) {
    const page = (redirectUri: string, state: string) => `<!doctype html><meta charset="utf-8"><title>Development sign-in</title>
<body style="font-family:system-ui;max-width:26rem;margin:15vh auto;padding:0 1rem;color:#0b1f33">
<h1 style="font-size:1.4rem">Development sign-in</h1>
<p style="color:#43536a">No real identity provider is configured, so any email is accepted. Never run this in production.</p>
<form method="post" action="/v1/auth/dev">
<input type="hidden" name="redirect_uri" value="${escapeHtml(redirectUri)}">
<input type="hidden" name="state" value="${escapeHtml(state)}">
<input name="email" type="email" required autofocus placeholder="you@example.com"
 style="width:100%;box-sizing:border-box;padding:.7rem;border:1px solid #dfe5ec;border-radius:.4rem;font-size:1rem">
<button style="margin-top:.8rem;padding:.7rem 1.2rem;border:0;border-radius:.4rem;background:#0f62fe;color:#fff;font-size:1rem">Sign in</button>
</form></body>`;

    app.get<{ Querystring: { redirect_uri?: string; state?: string } }>("/v1/auth/dev", async (request, reply) => {
      const redirectUri = allowed(request.query.redirect_uri, "redirect_uri");
      return reply.type("text/html").send(page(redirectUri, text(request.query.state, "state")));
    });

    app.post<{ Body: { redirect_uri?: string; state?: string; email?: string } }>("/v1/auth/dev", async (request, reply) => {
      const target = new URL(allowed(request.body?.redirect_uri, "redirect_uri"));
      target.searchParams.set("code", identity.codeFor(text(request.body?.email, "email")));
      target.searchParams.set("state", text(request.body?.state, "state"));
      return reply.redirect(target.toString(), 303);
    });
  }

  // ---- Payment events ------------------------------------------------------------------------

  app.post<{ Params: { provider: string } }>("/v1/webhooks/:provider", async (request) => {
    if (!billing || billing.name !== request.params.provider) {
      throw new ApiError(404, "not_found", `Billing through "${request.params.provider}" is not configured.`);
    }
    const event = billing.parseWebhook(request.rawBody ?? "", request.headers);
    const applied = await applyBillingEvent(db, billing.name, event);
    if (applied) await sendBillingEmail(db, mailer, billing.name, event);
    return { received: true, duplicate: !applied };
  });

  // ---- For the signed-in person ----------------------------------------------------------------

  app.register(async (me) => {
    me.addHook("onRequest", signedIn);

    me.post<{ Body?: { return_to?: string } }>("/v1/auth/logout", async (request) => {
      const returnTo = request.body?.return_to ? allowed(request.body.return_to, "return_to") : undefined;
      const idpSession = await endSession(db, request.sessionToken!);
      // Sending the browser here also ends the identity provider's session, so the next sign-in asks again.
      const logoutUrl = idpSession && returnTo && identity.logoutUrl ? identity.logoutUrl(idpSession, returnTo) : undefined;
      return { signed_out: true, logout_url: logoutUrl };
    });

    me.get("/v1/me", async (request) => ({
      account: request.user,
      subscriptions: (await listSubscriptions(db, request.user!.id)).map((s) => ({
        product: s.product,
        plan: s.plan,
        status: s.status,
        current_period_end: s.current_period_end,
      })),
    }));

    me.get<{ Params: { product: string } }>("/v1/products/:product/subscription", async (request) => {
      const id = await product(request.params.product);
      const accountId = request.user!.id;
      await joinProduct(db, accountId, id);
      const subscription = (await getSubscription(db, accountId, id))!;
      const [plan, month, day] = await Promise.all([
        getPlan(db, id, subscription.plan),
        usageThisMonth(db, accountId, id),
        usageToday(db, accountId, id),
      ]);
      return {
        product: id,
        plan: subscription.plan,
        status: subscription.status,
        current_period_end: subscription.current_period_end,
        cancel_at: subscription.cancel_at ?? null,
        // Which plans can be bought right now, so a product knows what to offer.
        billing: billing ? { provider: billing.name, plans: (await listPlans(db, id)).filter((p) => (p.priceCents ?? 0) > 0 && p.providerRefs[billing.name]).map((p) => p.name) } : null,
        limits: plan && { included: plan.included, daily: plan.daily ?? null, overage: plan.overage },
        usage: { month, day },
      };
    });

    me.get<{ Params: { product: string } }>("/v1/products/:product/keys", async (request) => ({
      keys: await listApiKeys(db, request.user!.id, await product(request.params.product)),
    }));

    me.post<{ Params: { product: string }; Body: { name?: string; expires_in_days?: number } }>("/v1/products/:product/keys", async (request, reply) => {
      const id = await product(request.params.product);
      await joinProduct(db, request.user!.id, id);
      const name = (request.body?.name ?? "").trim().slice(0, 60) || "default";
      const days = request.body?.expires_in_days;
      if (days !== undefined && days !== null && (!Number.isInteger(days) || days < 1 || days > 365)) {
        throw new ApiError(400, "bad_request", '"expires_in_days" must be a whole number from 1 to 365, or left out for a key that does not expire.');
      }
      const created = await createApiKey(db, request.user!.id, id, name, { expiresInDays: days ?? undefined });
      await sendKeyCreated(db, mailer, request.user!, id, { name, prefix: created.prefix });
      // The only time the full key is ever shown.
      return reply.status(201).send({ id: created.id, name, prefix: created.prefix, key: created.key, expires_at: created.expiresAt });
    });

    me.delete<{ Params: { id: string } }>("/v1/keys/:id", async (request) => {
      if (!(await revokeApiKey(db, request.user!.id, request.params.id))) {
        throw new ApiError(404, "not_found", "No such API key.");
      }
      return { revoked: true };
    });

    me.post<{ Params: { product: string }; Body: { plan?: string; return_url?: string } }>(
      "/v1/products/:product/checkout",
      async (request) => {
        if (!billing) throw new ApiError(503, "billing_off", "Paid plans are not available yet.");
        const id = await product(request.params.product);
        const { url } = await startCheckout(db, billing, {
          account: request.user!,
          product: id,
          plan: text(request.body?.plan, "plan"),
          returnUrl: allowed(request.body?.return_url, "return_url"),
        });
        return { checkout_url: url };
      },
    );

    me.post<{ Params: { product: string } }>("/v1/products/:product/cancel", async (request) => {
      if (!billing) throw new ApiError(503, "billing_off", "Paid plans are not available yet.");
      const endsAt = await cancelSubscription(db, billing, request.user!.id, await product(request.params.product));
      return { cancelling: true, ends_at: endsAt?.toISOString() ?? null };
    });
  });

  // ---- For operators: the console ------------------------------------------------------------

  app.register(async (admin) => {
    admin.addHook("onRequest", async (request) => {
      await signedIn(request);
      if (request.user!.role !== "operator") {
        throw new ApiError(403, "forbidden", "This area is for operators of the platform.");
      }
    });

    admin.get("/v1/admin/overview", async () => ({
      ...(await overview(db)),
      usage: await usageByDay(db, 30),
      product_summaries: await productSummaries(db),
      events: await recentBillingEvents(db, { limit: 8 }),
    }));

    admin.get("/v1/admin/products", async () => ({ products: await productSummaries(db) }));

    admin.get<{ Params: { product: string } }>("/v1/admin/products/:product", async (request) => {
      const id = await product(request.params.product);
      const summary = (await productSummaries(db)).find((p) => p.id === id)!;
      const perPlan = await db.query(
        "select plan, count(*)::int as customers from subscriptions where product = $1 group by plan",
        [id],
      );
      const counts = new Map(perPlan.rows.map((r) => [r.plan as string, r.customers as number]));
      return {
        ...summary,
        plans: (await listPlans(db, id)).map((plan) => ({ ...plan, customers: counts.get(plan.name) ?? 0 })),
        usage: await usageByDay(db, 30, id),
      };
    });

    admin.get<{ Querystring: { search?: string; product?: string; limit?: string; offset?: string } }>(
      "/v1/admin/customers",
      async (request) =>
        listCustomers(db, {
          search: request.query.search,
          product: request.query.product,
          limit: Number(request.query.limit) || undefined,
          offset: Number(request.query.offset) || undefined,
        }),
    );

    admin.get<{ Params: { id: string } }>("/v1/admin/customers/:id", async (request) => {
      const account = await getAccount(db, request.params.id);
      if (!account) throw new ApiError(404, "not_found", "No such customer.");
      const subscriptions = await listSubscriptions(db, account.id);
      return {
        account,
        subscriptions: await Promise.all(
          subscriptions.map(async (s) => ({
            product: s.product,
            plan: s.plan,
            status: s.status,
            provider: s.provider,
            current_period_end: s.current_period_end,
            usage: { month: await usageThisMonth(db, account.id, s.product), day: await usageToday(db, account.id, s.product) },
            keys: await listApiKeys(db, account.id, s.product),
          })),
        ),
        events: await recentBillingEvents(db, { accountId: account.id, limit: 20 }),
        emails: await recentEmails(db, { accountId: account.id, limit: 20 }),
      };
    });

    /** Moves a customer to a plan without a payment: a comped account, a trial, or a correction. */
    admin.post<{ Params: { id: string }; Body: { product?: string; plan?: string } }>(
      "/v1/admin/customers/:id/plan",
      async (request) => {
        const account = await getAccount(db, request.params.id);
        if (!account) throw new ApiError(404, "not_found", "No such customer.");
        const id = await product(text(request.body?.product, "product"));
        const plan = await getPlan(db, id, text(request.body?.plan, "plan"));
        if (!plan) throw new ApiError(404, "unknown_plan", `There is no "${request.body?.plan}" plan for ${id}.`);
        await setPlan(db, account.id, id, plan.name);
        return { product: id, plan: plan.name };
      },
    );

    /** Revokes a customer's key, for example after a reported leak, and tells the customer. */
    admin.delete<{ Params: { id: string } }>("/v1/admin/keys/:id", async (request) => {
      const revoked = await revokeApiKeyAsOperator(db, request.params.id);
      if (!revoked) throw new ApiError(404, "not_found", "No such active API key.");
      await sendKeyRevokedByOperator(db, mailer, revoked.account, revoked.product, revoked);
      return { revoked: true, account_id: revoked.account.id };
    });

    admin.get<{ Querystring: { limit?: string } }>("/v1/admin/events", async (request) => ({
      events: await recentBillingEvents(db, { limit: Number(request.query.limit) || 100 }),
    }));

    admin.get<{ Querystring: { limit?: string } }>("/v1/admin/emails", async (request) => ({
      emails: await recentEmails(db, { limit: Number(request.query.limit) || 100 }),
    }));

    /** Sends a test email to the operator who asked, to prove email is set up. */
    admin.post("/v1/admin/emails/test", async (request) => {
      if (!mailer) throw new ApiError(409, "email_off", "Email is switched off. Set EMAIL_PROVIDER on the platform service.");
      const sent = await sendTestEmail(db, mailer, request.user!);
      if (!sent) {
        const [last] = await recentEmails(db, { accountId: request.user!.id, limit: 1 });
        throw new ApiError(502, "email_failed", `The test email could not be sent: ${last?.error ?? "unknown error"}`);
      }
      return { sent: true, to: request.user!.email, provider: mailer.name };
    });

    admin.get("/v1/admin/settings", async () => {
      const plans = await db.query("select product, name, price_cents, currency, provider_refs from plans order by product, position");
      return {
        identity: { provider: identity.name, safe_for_production: !(identity instanceof DevIdentity) },
        billing: {
          provider: billing?.name ?? null,
          webhook_path: billing ? `/v1/webhooks/${billing.name}` : null,
          // A paid plan can only be sold once it has an id at the configured provider.
          plans: plans.rows
            .filter((p) => p.price_cents > 0)
            .map((p) => ({
              product: p.product,
              plan: p.name,
              price_cents: p.price_cents,
              currency: p.currency,
              ready: Boolean(billing && p.provider_refs[billing.name]),
            })),
        },
        email: { provider: mailer?.name ?? null, from: mailer?.from ?? null },
        operators: deps.operatorEmails,
        allowed_origins: deps.allowedOrigins,
      };
    });
  });

  return app;
}
