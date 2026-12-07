import type { Metadata } from "next";
import Link from "next/link";
import { Card, Empty, PageHeader, PlanBadge, Table } from "@/components/ui";
import { api } from "@/lib/api";
import { date, number } from "@/lib/format";
import type { CustomerRow, ProductSummary } from "@/lib/types";

export const metadata: Metadata = { title: "Customers" };

const PAGE = 50;

export default async function Customers({ searchParams }: { searchParams: Promise<{ search?: string; product?: string; page?: string }> }) {
  const { search = "", product = "", page = "1" } = await searchParams;
  const current = Math.max(1, Number(page) || 1);
  const query = new URLSearchParams({ limit: String(PAGE), offset: String((current - 1) * PAGE) });
  if (search) query.set("search", search);
  if (product) query.set("product", product);

  const [{ total, customers }, { products }] = await Promise.all([
    api<{ total: number; customers: CustomerRow[] }>(`/v1/admin/customers?${query}`),
    api<{ products: ProductSummary[] }>("/v1/admin/products"),
  ]);
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const link = (target: number) => {
    const params = new URLSearchParams();
    if (search) params.set("search", search);
    if (product) params.set("product", product);
    if (target > 1) params.set("page", String(target));
    return `/customers${params.size ? `?${params}` : ""}`;
  };

  return (
    <>
      <PageHeader title="Customers" lead="One account per person, with a separate plan on each product they have joined." />
      <form className="mb-5 flex flex-wrap gap-3" role="search">
        <label className="sr-only" htmlFor="search">Search by email or name</label>
        <input id="search" name="search" defaultValue={search} placeholder="Search by email or name" className="w-72 rounded-lg border border-line bg-white px-3.5 py-2 text-sm text-ink placeholder:text-body/60" />
        <label className="sr-only" htmlFor="product">Product</label>
        <select id="product" name="product" defaultValue={product} className="rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink">
          <option value="">All products</option>
          {products.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
        <button className="rounded-lg bg-ink px-4 py-2 text-sm font-medium text-white hover:bg-ink-soft">Search</button>
        {(search || product) && (
          <Link href="/customers" className="self-center text-sm text-accent hover:text-accent-dark">Clear</Link>
        )}
      </form>

      <Card>
        {customers.length ? (
          <Table head={["Customer", "Products and plans", { label: "Units, 30 days", right: true }, "Joined"]}>
            {customers.map((customer) => (
              <tr key={customer.id}>
                <td className="px-5 py-3">
                  <Link href={`/customers/${customer.id}`} className="font-medium text-accent hover:text-accent-dark">{customer.email}</Link>
                  {customer.name && <span className="ml-2 text-xs">{customer.name}</span>}
                  {customer.role === "operator" && <span className="ml-2 text-xs font-medium text-signal">Operator</span>}
                </td>
                <td className="px-5 py-3">
                  <div className="flex flex-wrap gap-1.5">
                    {customer.subscriptions.length
                      ? customer.subscriptions.map((s) => (
                          <span key={s.product} className="inline-flex items-center gap-1 text-xs">
                            {s.product} <PlanBadge plan={s.plan} status={s.status} />
                          </span>
                        ))
                      : "None yet"}
                  </div>
                </td>
                <td className="px-5 py-3 text-right tabular-nums">{number(customer.units_30d)}</td>
                <td className="whitespace-nowrap px-5 py-3">{date(customer.created_at)}</td>
              </tr>
            ))}
          </Table>
        ) : (
          <Empty>{search || product ? "No customers match this search." : "No one has signed up yet."}</Empty>
        )}
      </Card>

      <div className="mt-4 flex items-center justify-between text-sm">
        <p>{number(total)} {total === 1 ? "customer" : "customers"}</p>
        {pages > 1 && (
          <nav aria-label="Pages" className="flex items-center gap-4">
            {current > 1 && <Link href={link(current - 1)} className="text-accent hover:text-accent-dark">← Previous</Link>}
            <span>Page {current} of {pages}</span>
            {current < pages && <Link href={link(current + 1)} className="text-accent hover:text-accent-dark">Next →</Link>}
          </nav>
        )}
      </div>
    </>
  );
}
