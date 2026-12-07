import Link from "next/link";
import { EventsTable } from "@/components/Events";
import { Card, Empty, PageHeader, Stat, Table, UsageChart } from "@/components/ui";
import { api } from "@/lib/api";
import { moneyByCurrency, number } from "@/lib/format";
import type { Overview } from "@/lib/types";

export default async function OverviewPage() {
  const data = await api<Overview>("/v1/admin/overview");
  return (
    <>
      <PageHeader title="Overview" lead="Everything running on this platform, across all products." />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Monthly recurring revenue" value={moneyByCurrency(data.mrr)} note="Plan price of every active paid subscription" />
        <Stat label="Paying customers" value={number(data.paying)} note={`Across ${data.products} ${data.products === 1 ? "product" : "products"}`} />
        <Stat label="Accounts" value={number(data.accounts)} note={`${number(data.new_accounts_30d)} new in the last 30 days`} />
        <Stat label="Payments failing" value={number(data.past_due)} note="Subscriptions the provider is retrying" tone={data.past_due ? "warn" : undefined} />
      </div>

      <Card title="Usage, last 30 days (all products)" className="mt-6">
        <UsageChart data={data.usage} unit="units" />
      </Card>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <Card title="Products" action={<Link href="/products" className="text-sm text-accent hover:text-accent-dark">All products</Link>}>
          {data.product_summaries.length ? (
            <Table head={["Product", { label: "Customers", right: true }, { label: "Paying", right: true }, { label: "MRR", right: true }]}>
              {data.product_summaries.map((product) => (
                <tr key={product.id}>
                  <td className="px-5 py-3">
                    <Link href={`/products/${product.id}`} className="font-medium text-accent hover:text-accent-dark">
                      {product.name}
                    </Link>
                  </td>
                  <td className="px-5 py-3 text-right tabular-nums">{number(product.customers)}</td>
                  <td className="px-5 py-3 text-right tabular-nums">{number(product.paying)}</td>
                  <td className="px-5 py-3 text-right tabular-nums text-ink">{moneyByCurrency(product.mrr)}</td>
                </tr>
              ))}
            </Table>
          ) : (
            <Empty>No product has registered yet. A product appears here the first time it starts.</Empty>
          )}
        </Card>
        <Card title="Recent payments" action={<Link href="/payments" className="text-sm text-accent hover:text-accent-dark">All payments</Link>}>
          <EventsTable events={data.events.slice(0, 6)} />
        </Card>
      </div>
    </>
  );
}
