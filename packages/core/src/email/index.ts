import nodemailer from "nodemailer";
import type { Db } from "../db";

/**
 * The email contract. The platform only ever talks to this interface; each sending
 * service is one adapter that implements it.
 */
export interface Email {
  to: string;
  subject: string;
  text: string;
  html?: string;
  /** Shown as the sender's name, usually the product. The address always comes from configuration. */
  fromName?: string;
}

export interface Mailer {
  readonly name: string;
  /** The address emails are sent from, for display in the console. */
  readonly from: string;
  send(email: Email): Promise<void>;
}

export interface Sender {
  /** Default sender name, used when an email does not set one. */
  name: string;
  address: string;
  replyTo?: string;
}

/** Accepts "Name <a@b.c>" or a bare address. */
export function parseSender(from: string, replyTo?: string): Sender {
  const match = /^\s*(.*?)\s*<([^<>\s]+@[^<>\s]+)>\s*$/.exec(from);
  const address = match ? match[2]! : from.trim();
  if (!/^[^@\s]+@[^@\s]+$/.test(address)) throw new Error(`EMAIL_FROM is not an email address: "${from}".`);
  return { name: match?.[1]?.replace(/^"|"$/g, "") || "Notifications", address, replyTo: replyTo?.trim() || undefined };
}

// Quotes and line breaks cannot appear in a display name without breaking the header.
const fromHeader = (sender: Sender, email: Email) => `"${(email.fromName ?? sender.name).replace(/["\r\n]/g, "")}" <${sender.address}>`;

/** Keeps emails in memory and optionally prints them. Sends nothing. For local development and tests. */
export class LogMailer implements Mailer {
  readonly name = "log";
  readonly from = "not sent";
  sent: Email[] = [];
  constructor(private readonly print: (line: string) => void = () => undefined) {}
  async send(email: Email): Promise<void> {
    this.sent.push(email);
    this.print(`[email not sent, EMAIL_PROVIDER=log] to ${email.to}: ${email.subject}`);
  }
}

export class ResendMailer implements Mailer {
  readonly name = "resend";
  readonly from: string;
  constructor(private readonly config: { apiKey: string; sender: Sender }) {
    this.from = config.sender.address;
  }
  async send(email: Email): Promise<void> {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${this.config.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        from: fromHeader(this.config.sender, email),
        to: [email.to],
        subject: email.subject,
        text: email.text,
        html: email.html,
        reply_to: this.config.sender.replyTo,
      }),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      throw new Error(`Resend refused the email: ${body.message ?? `HTTP ${res.status}`}`);
    }
  }
}

/** Any SMTP server: Amazon SES, Postmark, Mailgun, a company mail server, or a local catcher such as Mailpit. */
export class SmtpMailer implements Mailer {
  readonly name = "smtp";
  readonly from: string;
  private readonly transport: nodemailer.Transporter;
  /** @param url e.g. smtps://user:password@smtp.example.com:465 or smtp://localhost:1025 */
  constructor(private readonly config: { url: string; sender: Sender }) {
    this.from = config.sender.address;
    this.transport = nodemailer.createTransport(config.url);
  }
  async send(email: Email): Promise<void> {
    await this.transport.sendMail({
      from: fromHeader(this.config.sender, email),
      to: email.to,
      subject: email.subject,
      text: email.text,
      html: email.html,
      replyTo: this.config.sender.replyTo,
    });
  }
}

/** Builds the mailer named by EMAIL_PROVIDER, or returns null when email is switched off. */
export function mailerFromEnv(env: Record<string, string | undefined>, print?: (line: string) => void): Mailer | null {
  const provider = (env.EMAIL_PROVIDER ?? "none").toLowerCase();
  const sender = () => {
    if (!env.EMAIL_FROM) throw new Error(`EMAIL_PROVIDER=${provider} needs EMAIL_FROM, e.g. "Acme <notifications@acme.com>".`);
    return parseSender(env.EMAIL_FROM, env.EMAIL_REPLY_TO);
  };
  switch (provider) {
    case "none":
      return null;
    case "log":
      return new LogMailer(print);
    case "resend":
      if (!env.RESEND_API_KEY) throw new Error("EMAIL_PROVIDER=resend needs RESEND_API_KEY to be set.");
      return new ResendMailer({ apiKey: env.RESEND_API_KEY, sender: sender() });
    case "smtp":
      if (!env.SMTP_URL) throw new Error("EMAIL_PROVIDER=smtp needs SMTP_URL, e.g. smtps://user:password@smtp.example.com:465");
      return new SmtpMailer({ url: env.SMTP_URL, sender: sender() });
    default:
      throw new Error(`EMAIL_PROVIDER must be resend, smtp, log or none (got "${provider}").`);
  }
}

export interface Delivery extends Email {
  /** What the email is, e.g. "welcome" or "payment_failed". Shown in the console. */
  kind: string;
  accountId?: string;
  product?: string;
}

/**
 * Sends an email and records the attempt. Never throws: a failed email must not fail
 * the request or payment event that caused it. Returns whether it was sent.
 */
export async function deliver(db: Db, mailer: Mailer | null, delivery: Delivery): Promise<boolean> {
  if (!mailer) return false;
  let error: string | null = null;
  try {
    await mailer.send(delivery);
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }
  await db
    .query(
      `insert into emails (account_id, product, kind, recipient, subject, status, error, provider)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [delivery.accountId ?? null, delivery.product ?? null, delivery.kind, delivery.to, delivery.subject, error ? "failed" : "sent", error, mailer.name],
    )
    .catch(() => undefined);
  return !error;
}

export interface EmailRow {
  id: string;
  account_id: string | null;
  product: string | null;
  kind: string;
  recipient: string;
  subject: string;
  status: "sent" | "failed";
  error: string | null;
  provider: string;
  created_at: string;
}

export async function recentEmails(db: Db, options: { accountId?: string; limit?: number } = {}): Promise<EmailRow[]> {
  const res = await db.query(
    `select id::text, account_id, product, kind, recipient, subject, status, error, provider, created_at
       from emails where ($1::text is null or account_id = $1) order by created_at desc, id desc limit $2`,
    [options.accountId ?? null, Math.min(options.limit ?? 50, 200)],
  );
  return res.rows as EmailRow[];
}
