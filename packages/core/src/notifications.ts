import type { Account } from "./accounts";
import type { BillingEvent } from "./billing/types";
import type { Db } from "./db";
import { deliver, type Mailer } from "./email/index";
import { render, type Message } from "./email/template";
import type { Plan } from "./plans";

/**
 * Every email the platform sends to customers. Each function builds the message, sends it
 * through the configured mailer and records the attempt. None of them throws.
 */

function money(cents: number, currency: string): string {
  return new Intl.NumberFormat("en", { style: "currency", currency }).format(cents / 100);
}

async function productInfo(db: Db, id: string): Promise<{ name: string; dashboard?: string }> {
  const res = await db.query("select name, url from products where id = $1", [id]).catch(() => null);
  const row = res?.rows[0];
  return { name: row?.name ?? id, dashboard: row?.url ? `${String(row.url).replace(/\/$/, "")}/dashboard` : undefined };
}

const dashboardAction = (url: string | undefined, label = "Open your dashboard") => (url ? { label, url } : undefined);

/** Sent the first time an account joins a product. */
export async function sendWelcome(db: Db, mailer: Mailer | null, account: Account, product: string): Promise<boolean> {
  if (!mailer) return false;
  const info = await productInfo(db, product);
  const message: Message = {
    productName: info.name,
    subject: `Welcome to ${info.name}`,
    paragraphs: [
      `Your ${info.name} account is ready. You are on the free plan, with no card needed.`,
      "The next step is to create an API key in your dashboard and make your first request.",
    ],
    action: dashboardAction(info.dashboard, "Create an API key"),
    reason: `You are receiving this because you signed up for ${info.name} with this address.`,
  };
  return deliver(db, mailer, { ...render(account.email, message), kind: "welcome", accountId: account.id, product });
}

/** A security notice: someone with access to the account made a new key. */
export async function sendKeyCreated(
  db: Db,
  mailer: Mailer | null,
  account: Account,
  product: string,
  key: { name: string; prefix: string },
): Promise<boolean> {
  if (!mailer) return false;
  const info = await productInfo(db, product);
  const message: Message = {
    productName: info.name,
    subject: `A new ${info.name} API key was created`,
    paragraphs: [
      `An API key named "${key.name}", starting with ${key.prefix}, was just created on your account.`,
      "If this was you, nothing more is needed. If it was not, revoke the key in your dashboard now.",
    ],
    action: dashboardAction(info.dashboard, "Review your API keys"),
    reason: `You are receiving this security notice because you have a ${info.name} account.`,
  };
  return deliver(db, mailer, { ...render(account.email, message), kind: "key_created", accountId: account.id, product });
}

/** Tells the customer that an operator revoked one of their keys. */
export async function sendKeyRevokedByOperator(
  db: Db,
  mailer: Mailer | null,
  account: Account,
  product: string,
  key: { name: string; prefix: string },
): Promise<boolean> {
  if (!mailer) return false;
  const info = await productInfo(db, product);
  const message: Message = {
    productName: info.name,
    subject: `One of your ${info.name} API keys was revoked by our team`,
    paragraphs: [
      `The API key named "${key.name}", starting with ${key.prefix}, was revoked by the ${info.name} team and no longer works.`,
      "We do this when a key appears to have been exposed. Create a new key in your dashboard and update anything that used the old one.",
    ],
    action: dashboardAction(info.dashboard, "Create a new API key"),
    reason: `You are receiving this security notice because you have a ${info.name} account.`,
  };
  return deliver(db, mailer, { ...render(account.email, message), kind: "key_revoked", accountId: account.id, product });
}

/** Emails the customer about a payment event that was just applied. */
export async function sendBillingEmail(db: Db, mailer: Mailer | null, providerName: string, event: BillingEvent): Promise<boolean> {
  if (!mailer || event.type === "ignored") return false;
  const res = await db
    .query(
      `select a.id, a.email, e.product, e.plan, e.amount_cents, e.currency
         from billing_events e join accounts a on a.id = e.account_id
        where e.provider = $1 and e.event_id = $2`,
      [providerName, event.id],
    )
    .catch(() => null);
  const row = res?.rows[0];
  if (!row?.product) return false; // the event matched no customer
  const info = await productInfo(db, row.product);
  const amount = row.amount_cents !== null && row.currency ? money(row.amount_cents, row.currency) : null;
  const reason = `You are receiving this because you have a ${info.name} subscription.`;

  const messages: Record<string, Omit<Message, "productName" | "reason">> = {
    subscription_active: {
      subject: `You are on the ${row.plan} plan of ${info.name}`,
      paragraphs: [
        `Your ${info.name} ${row.plan} plan is active.${amount ? ` We received your payment of ${amount}.` : ""}`,
        "The plan renews each month until you cancel.",
      ],
      action: dashboardAction(info.dashboard),
    },
    payment_succeeded: {
      subject: `${info.name}: payment received`,
      paragraphs: [`We received your payment${amount ? ` of ${amount}` : ""} for the ${info.name} ${row.plan} plan. Nothing else is needed.`],
    },
    payment_failed: {
      subject: `${info.name}: your payment did not go through`,
      paragraphs: [
        `We could not take the payment for your ${info.name} ${row.plan} plan. It will be tried again automatically.`,
        "Your plan keeps working for now. If the payment keeps failing, the subscription ends and your account returns to the free plan. Please check your card.",
      ],
      action: dashboardAction(info.dashboard),
    },
    subscription_cancelled: {
      subject: `${info.name}: your subscription has ended`,
      paragraphs: [
        `Your paid ${info.name} subscription has ended and your account is on the free plan.`,
        "Your API keys keep working within the free limits.",
      ],
      action: dashboardAction(info.dashboard),
    },
  };
  const chosen = messages[event.type];
  if (!chosen) return false;
  return deliver(db, mailer, {
    ...render(row.email, { ...chosen, productName: info.name, reason }),
    kind: event.type,
    accountId: row.id,
    product: row.product,
  });
}

/**
 * Tells the customer once per month when they pass 80% and 100% of the units their plan includes.
 * Call it after recording usage.
 */
export async function sendUsageNotice(
  db: Db,
  mailer: Mailer | null,
  input: { accountId: string; email: string; product: string; unit: string; plan: Plan; usedBefore: number; usedAfter: number },
): Promise<boolean> {
  if (!mailer) return false;
  const { plan, usedBefore, usedAfter, unit } = input;
  const crossed = (fraction: number) => usedBefore < plan.included * fraction && usedAfter >= plan.included * fraction;
  const kind = crossed(1) ? "usage_100" : crossed(0.8) ? "usage_80" : null;
  if (!kind) return false;

  const period = new Date().toISOString().slice(0, 7);
  const first = await db
    .query("insert into notices (account_id, product, kind, period) values ($1, $2, $3, $4) on conflict do nothing", [
      input.accountId,
      input.product,
      kind,
      period,
    ])
    .catch(() => null);
  if (!first?.rowCount) return false;

  const info = await productInfo(db, input.product);
  const used = `${usedAfter} of the ${plan.included} ${unit}`;
  const message: Message =
    kind === "usage_80"
      ? {
          productName: info.name,
          subject: `${info.name}: you have used 80% of this month's ${unit}`,
          paragraphs: [
            `You have used ${used} included in the ${plan.name} plan this month.`,
            plan.overage
              ? `Requests keep working past the included amount; extra ${unit} are billed.`
              : "When you reach the limit, requests are refused until next month. Upgrade to keep going.",
          ],
          action: dashboardAction(info.dashboard, "See your usage"),
          reason: `You are receiving this because your ${info.name} account is close to its monthly limit.`,
        }
      : {
          productName: info.name,
          subject: `${info.name}: you have used all of this month's included ${unit}`,
          paragraphs: [
            `You have used ${used} included in the ${plan.name} plan this month.`,
            plan.overage
              ? `Requests keep working; extra ${unit} are billed, up to the safety limit.`
              : "Further requests are refused until the month resets. Upgrade to keep going.",
          ],
          action: dashboardAction(info.dashboard, "See your usage"),
          reason: `You are receiving this because your ${info.name} account has reached its monthly limit.`,
        };
  return deliver(db, mailer, { ...render(input.email, message), kind, accountId: input.accountId, product: input.product });
}

/** Lets an operator check that email is set up correctly. */
export async function sendTestEmail(db: Db, mailer: Mailer | null, account: Account): Promise<boolean> {
  if (!mailer) return false;
  const message: Message = {
    productName: "SpecCore",
    subject: "Test email from your platform",
    paragraphs: [
      "This is a test sent from the operator console.",
      `If you are reading it in your inbox, email through ${mailer.name} is working and customers will receive their welcome, security, payment and usage emails.`,
    ],
    reason: "You are receiving this because you pressed Send test email in the console.",
  };
  return deliver(db, mailer, { ...render(account.email, message), kind: "test", accountId: account.id });
}
