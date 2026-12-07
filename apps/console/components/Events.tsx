import Link from "next/link";
import { capitalise, dateTime, eventLabels, money } from "@/lib/format";
import type { BillingEvent } from "@/lib/types";
import { Badge, Empty, Table } from "./ui";

const tone = { subscription_active: "green", payment_succeeded: "green", payment_failed: "warn", subscription_cancelled: "neutral" } as const;

export function EventsTable({ events, showCustomer = true }: { events: BillingEvent[]; showCustomer?: boolean }) {
  if (!events.length) return <Empty>No payment events yet.</Empty>;
  return (
    <Table head={["When", "Event", ...(showCustomer ? ["Customer"] : []), "Product", "Plan", { label: "Amount", right: true }, "Provider"]}>
      {events.map((event) => (
        <tr key={event.id}>
          <td className="whitespace-nowrap px-5 py-3">{dateTime(event.received_at)}</td>
          <td className="px-5 py-3">
            <Badge tone={tone[event.type as keyof typeof tone] ?? "neutral"}>{eventLabels[event.type] ?? event.type}</Badge>
          </td>
          {showCustomer && (
            <td className="px-5 py-3">
              {event.account_id ? (
                <Link href={`/customers/${event.account_id}`} className="text-accent hover:text-accent-dark">
                  {event.email}
                </Link>
              ) : (
                "Not matched"
              )}
            </td>
          )}
          <td className="px-5 py-3">{event.product ?? "—"}</td>
          <td className="px-5 py-3">{event.plan ?? "—"}</td>
          <td className="px-5 py-3 text-right tabular-nums text-ink">
            {event.amount_cents !== null && event.currency ? money(event.amount_cents, event.currency) : "—"}
          </td>
          <td className="px-5 py-3">{capitalise(event.provider)}</td>
        </tr>
      ))}
    </Table>
  );
}
