import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge, Card, PageHeader, Stat, Table, UsageChart } from "@/components/ui";
import { api, PlatformError } from "@/lib/api";
import { capitalise, money, moneyByCurrency, number } from "@/lib/format";
import type { ProductDetail, Settings } from "@/lib/types";

export default async function Product({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let product: ProductDetail;
  try {
    product = await api<ProductDetail>(`/v1/admin/products/${encodeURIComponent(id)}`);
  } catch (err) {
    if (err instanceof PlatformError && err.status === 404) notFound();
    throw err;
  }
  const { billing } = await api<Settings>("/v1/admin/settings");

  return (
    <>
      <PageHeader title={product.name} lead={`${product.url ?? product.id} · metered in ${product.unit}`} back={{ href: "/products", label: "Products" }}>
        <Link href={`/customers?product=${product.id}`} className="rounded-lg border border-line bg-white px-3.5 py-2 text-sm font-medium text-ink hover:border-accent">
          View customers
        </Link>
      </PageHeader>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Monthly recurring revenue" value={moneyByCurrency(product.mrr)} />
        <Stat label="Customers" value={number(product.customers)} />
        <Stat label="Paying" value={number(product.paying)} />
        <Stat label={`${capitalise(product.unit)}, last 30 days`} value={number(product.units_30d)} />
      </div>

      <Card title={`${capitalise(product.unit)} per day, last 30 days`} className="mt-6">
        <UsageChart data={product.usage} unit={product.unit} />
      </Card>

      <Card title="Plans" className="mt-6">
        <Table head={["Plan", { label: "Price a month", right: true }, { label: `Included ${product.unit}`, right: true }, "Beyond the included amount", { label: "Customers", right: true }, "Billing"]}>
          {product.plans.map((plan) => {
            const ref = billing.provider ? plan.providerRefs[billing.provider] : undefined;
            return (
              <tr key={plan.name}>
                <td className="px-5 py-3 font-medium capitalize text-ink">{plan.name}</td>
                <td className="px-5 py-3 text-right tabular-nums">{plan.priceCents ? money(plan.priceCents, plan.currency) : "Free"}</td>
                <td className="px-5 py-3 text-right tabular-nums">
                  {number(plan.included)}
                  {plan.daily ? <span className="text-xs"> · {number(plan.daily)} a day</span> : null}
                </td>
                <td className="px-5 py-3">
                  {plan.overage ? `Keeps working, up to ${number(plan.included * (plan.overageCapMultiple ?? 5))}` : "Requests are refused"}
                </td>
                <td className="px-5 py-3 text-right tabular-nums">{number(plan.customers)}</td>
                <td className="px-5 py-3">
                  {!plan.priceCents ? (
                    <span className="text-xs">No payment needed</span>
                  ) : ref ? (
                    <Badge tone="green">Ready · {ref}</Badge>
                  ) : (
                    <Badge tone="warn">{billing.provider ? `Not set up at ${capitalise(billing.provider)}` : "Billing is off"}</Badge>
                  )}
                </td>
              </tr>
            );
          })}
        </Table>
      </Card>
    </>
  );
}
