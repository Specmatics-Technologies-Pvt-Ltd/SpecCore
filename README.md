# SpecCore

Everything a small API product needs that is not the product itself: accounts, sign-in, API keys,
usage metering, plans and quotas, subscriptions, emails and an operator console. Build it once, and
each new product starts with all of it working.

The platform never depends on one vendor. Sign-in, payments and email each sit behind a small
interface, and a setting chooses the adapter.

| Concern | Adapters | Setting |
|---|---|---|
| Sign-in | WorkOS, any OpenID Connect provider (Zitadel, Keycloak, Auth0, Okta, ...), `dev` for local use | `IDENTITY_PROVIDER` |
| Payments | Razorpay, Stripe, Paddle | `BILLING_PROVIDER` |
| Email | Resend, any SMTP server, `log` (prints, sends nothing) | `EMAIL_PROVIDER` |

Status: Razorpay is exercised against its test mode, and the Resend and SMTP adapters have sent real
email. The Stripe, Paddle and OpenID Connect adapters are written from each provider's
documentation and covered by unit tests, but have not yet been run against the live services.

## What is in this repository

```
packages/core            The library: data model, plan rules, and the three adapter interfaces
services/platform        Platform API: sign-in, API keys, checkout, payment webhooks, console data
apps/console             Operator console (Next.js): products, customers, usage, payments, settings
gateway                  Kong configuration: routing, rate limits, upload size, request ids
```

Products live in their own repositories and use `packages/core` as a library. The first one is
[EasyDocParse](https://easydocparse.com), a document extraction API; the gateway configuration here
routes to it as a worked example.

A product uses the core as a library, so checking an API key is one database query and not a
network call. The platform service exists for the jobs that belong to no single product:
finishing a sign-in, receiving payment events, and serving the console.

## How the pieces fit

```
Browser / developer's code
        │
   Kong gateway            routing, rate limits, upload size, request ids
        │
 ┌──────┴────────┐
 Product API     Platform API ── identity adapter ── WorkOS / OIDC
 (key, quota,    (sign-in, keys, ── billing adapter ── Razorpay / Stripe / Paddle
  metering)       webhooks)      ── email adapter ── Resend
        └──────┬────────┘
            Postgres
```

- One account per person, across all products.
- A separate plan, API keys and usage for each product an account has joined.
- Products register themselves and their plans at start-up (`registerProduct`).
- Plans follow one model: a free plan with a monthly and a daily cap that never bills, and paid
  plans that include a monthly amount and keep working beyond it, up to a safety limit.

## Run it locally

Requirements: Node 20.11 or later, Postgres, and Docker for the gateway.

```bash
npm install
cp .platform.env.example .platform.env     # then edit it
createdb platform                          # DATABASE_URL in .platform.env points at it

npm run start -w @speccore/platform        # platform API on :8788
(cd apps/console && npm install && npm run build && npm start)   # console on :3230
(cd gateway && docker compose up -d)       # gateway on :8100
```

The platform service reads `.env` and `.platform.env` from the repository root. Real environment
variables always win, so production needs no files. A product's API uses the same database as the
platform service, so that it can check API keys and record usage itself.

With `IDENTITY_PROVIDER=dev` the sign-in page accepts any email with no proof. That is for trying
the platform on your own machine; the service refuses to start with it when `NODE_ENV=production`.

With WorkOS, a product can show sign-in on its own page instead of sending people to the hosted
one. Set `WORKOS_SIGN_IN_METHODS` to the ways you have switched on in WorkOS, from `google`,
`github`, `code` (a code sent by email) and `password`. The product reads the list from
`GET /v1/auth/methods` and uses `/v1/auth/url?method=`, `/v1/auth/code`, `/v1/auth/code/verify` and
`/v1/auth/password`. Left unset, sign-in goes to the hosted page as before.

With `BILLING_PROVIDER=paddle`, set `PADDLE_API_KEY`, `PADDLE_WEBHOOK_SECRET` and
`PADDLE_CHECKOUT_URL` (the product's page that loads Paddle.js), and `PADDLE_SANDBOX=true` for the
test account. `npm run billing:setup -w @speccore/platform` creates a Paddle product and monthly
price for each paid plan. Point a Paddle notification destination at `/v1/webhooks/paddle` with the
`subscription.*` and `transaction.*` events. Cancelling runs to the end of the paid period.

Emails listed in `OPERATOR_EMAILS` become operators when they sign in, and only operators can open
the console.

## Payments

Each paid plan needs an id at the payment provider.

```bash
npm run billing:setup -w @speccore/platform                                # Razorpay: creates missing plans
npm run billing:setup -w @speccore/platform -- set <product> <plan> <id>   # any provider: record an id
```

Point the provider's webhooks at `<platform address>/v1/webhooks/<provider>`. Every event is
verified against the webhook secret, recorded once, and translated into one of four platform
events: subscription started, renewal paid, payment failed, subscription ended.

## Emails

Customers are emailed when they join a product, when an API key is created on their account, when a
subscription starts, renews, fails to renew or ends, and once each when they pass 80% and 100% of
the amount their plan includes. Each email is sent as plain text and HTML, shows the product's name
as the sender, and is recorded (recipient, subject and result, not the content) for the console's
Emails page. A failed email never fails the request or payment event that caused it.

For local development, point `SMTP_URL` at a mail catcher such as Mailpit:

```bash
docker run -d -p 1026:1025 -p 8026:8025 axllent/mailpit   # then open http://localhost:8026
```

## Adding an adapter

Implement the interface and add a case to the matching `...FromEnv` function.

- Payments: `BillingProvider` in `packages/core/src/billing/types.ts`
- Sign-in: `IdentityProvider` in `packages/core/src/identity/types.ts`
- Email: `Mailer` in `packages/core/src/email/index.ts`

## Tests

```bash
npm test          # needs a local Postgres; creates platform_test
npm run typecheck
```

## Not built yet

- Charging for usage beyond a plan's included amount (the usage is already counted).
- A per-customer request log in the console.

## Licence

Apache License 2.0. See `LICENSE`.
