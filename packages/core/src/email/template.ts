import type { Email } from "./index";

export interface Message {
  /** The product the email is from; shown as the sender's name and in the header. */
  productName: string;
  subject: string;
  /** Plain paragraphs. No markup; each is escaped for the HTML version. */
  paragraphs: string[];
  /** One button, for the single thing the reader might do next. */
  action?: { label: string; url: string };
  /** Why the reader is getting this email. */
  reason: string;
}

const escape = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Renders one message as both plain text and simple HTML that reads well in any mail client. */
export function render(to: string, message: Message): Email {
  const text = [
    ...message.paragraphs,
    ...(message.action ? [`${message.action.label}: ${message.action.url}`] : []),
    `--\n${message.productName}\n${message.reason}`,
  ].join("\n\n");

  const paragraphs = message.paragraphs
    .map((p) => `<p style="margin:0 0 16px;font-size:15px;line-height:24px;color:#43536a">${escape(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
  const button = message.action
    ? `<p style="margin:24px 0 8px"><a href="${escape(message.action.url)}" style="display:inline-block;background:#0f62fe;color:#ffffff;text-decoration:none;font-size:15px;font-weight:600;padding:12px 20px;border-radius:6px">${escape(message.action.label)}</a></p>`
    : "";
  const html = `<!doctype html><html lang="en"><body style="margin:0;padding:0;background:#f4f6f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6f9;padding:32px 16px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #dfe5ec;border-radius:10px">
<tr><td style="padding:22px 32px;border-bottom:1px solid #dfe5ec;font-size:16px;font-weight:700;color:#0b1f33">${escape(message.productName)}</td></tr>
<tr><td style="padding:28px 32px 20px">
<h1 style="margin:0 0 18px;font-size:20px;line-height:28px;color:#0b1f33">${escape(message.subject)}</h1>
${paragraphs}${button}
</td></tr>
<tr><td style="padding:18px 32px;border-top:1px solid #dfe5ec;font-size:12px;line-height:18px;color:#6b7a8f">${escape(message.reason)}</td></tr>
</table></td></tr></table></body></html>`;

  return { to, subject: message.subject, text, html, fromName: message.productName };
}
