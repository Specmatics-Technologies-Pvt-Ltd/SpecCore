import Link from "next/link";
import { dateTime } from "@/lib/format";
import type { EmailRow } from "@/lib/types";
import { Badge, Empty, Table } from "./ui";

const kinds: Record<string, string> = {
  welcome: "Welcome",
  key_created: "New API key",
  key_revoked: "Key revoked by operator",
  subscription_active: "Subscription started",
  payment_succeeded: "Renewal paid",
  payment_failed: "Payment failed",
  subscription_cancelled: "Subscription ended",
  usage_80: "80% of plan used",
  usage_100: "Plan limit reached",
  test: "Test",
};

export function EmailsTable({ emails, showRecipient = true }: { emails: EmailRow[]; showRecipient?: boolean }) {
  if (!emails.length) return <Empty>No emails yet.</Empty>;
  return (
    <Table head={["When", "Email", ...(showRecipient ? ["To"] : []), "Product", "Result"]}>
      {emails.map((email) => (
        <tr key={email.id}>
          <td className="whitespace-nowrap px-5 py-3 align-top">{dateTime(email.created_at)}</td>
          <td className="px-5 py-3 align-top">
            <span className="font-medium text-ink">{kinds[email.kind] ?? email.kind}</span>
            <span className="block text-xs">{email.subject}</span>
          </td>
          {showRecipient && (
            <td className="px-5 py-3 align-top">
              {email.account_id ? (
                <Link href={`/customers/${email.account_id}`} className="text-accent hover:text-accent-dark">{email.recipient}</Link>
              ) : (
                email.recipient
              )}
            </td>
          )}
          <td className="px-5 py-3 align-top">{email.product ?? "—"}</td>
          <td className="px-5 py-3 align-top">
            {email.status === "sent" ? (
              email.provider === "log" ? <Badge tone="warn">Logged, not sent</Badge> : <Badge tone="green">Sent via {email.provider}</Badge>
            ) : (
              <>
                <Badge tone="danger">Failed</Badge>
                <span className="mt-1 block max-w-xs text-xs text-danger">{email.error}</span>
              </>
            )}
          </td>
        </tr>
      ))}
    </Table>
  );
}
