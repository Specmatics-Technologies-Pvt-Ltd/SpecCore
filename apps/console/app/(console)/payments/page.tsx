import type { Metadata } from "next";
import { EventsTable } from "@/components/Events";
import { Card, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";
import type { BillingEvent } from "@/lib/types";

export const metadata: Metadata = { title: "Payments" };

export default async function Payments() {
  const { events } = await api<{ events: BillingEvent[] }>("/v1/admin/events?limit=100");
  return (
    <>
      <PageHeader title="Payments" lead="The latest 100 events received from the payment provider, in the platform's own terms. Amounts are in the currency the customer was charged." />
      <Card>
        <EventsTable events={events} />
      </Card>
    </>
  );
}
