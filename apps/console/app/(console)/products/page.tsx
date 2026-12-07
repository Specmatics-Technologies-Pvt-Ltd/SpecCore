import type { Metadata } from "next";
import Link from "next/link";
import { Card, Empty, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";
import { moneyByCurrency, number } from "@/lib/format";
import type { ProductSummary } from "@/lib/types";

export const metadata: Metadata = { title: "Products" };

export default async function Products() {
  const { products } = await api<{ products: ProductSummary[] }>("/v1/admin/products");
  return (
    <>
      <PageHeader title="Products" lead="Each product registers itself with the platform when it starts, along with its plans." />
      {products.length === 0 && (
        <Card>
          <Empty>No product has registered yet.</Empty>
        </Card>
      )}
      <div className="grid gap-5 md:grid-cols-2">
        {products.map((product) => (
          <Link key={product.id} href={`/products/${product.id}`} className="group rounded-xl border border-line bg-white p-5 transition-shadow hover:shadow-md">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold group-hover:text-accent">{product.name}</h2>
                <p className="mt-0.5 text-xs">{product.url ?? product.id} · metered in {product.unit}</p>
              </div>
              <span aria-hidden="true" className="text-accent transition-transform group-hover:translate-x-1">→</span>
            </div>
            <dl className="mt-5 grid grid-cols-4 gap-3 text-sm">
              {[
                ["Customers", number(product.customers)],
                ["Paying", number(product.paying)],
                ["MRR", moneyByCurrency(product.mrr)],
                [`${product.unit}, 30 days`, number(product.units_30d)],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt className="text-xs capitalize">{label}</dt>
                  <dd className="mt-1 font-semibold tabular-nums text-ink">{value}</dd>
                </div>
              ))}
            </dl>
          </Link>
        ))}
      </div>
    </>
  );
}
