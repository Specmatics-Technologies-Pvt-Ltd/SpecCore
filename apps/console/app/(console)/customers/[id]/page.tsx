import { notFound } from "next/navigation";
import { EmailsTable } from "@/components/Emails";
import { EventsTable } from "@/components/Events";
import { Badge, Card, Empty, PageHeader, PlanBadge, Table } from "@/components/ui";
import { api, PlatformError } from "@/lib/api";
import { capitalise, date, number } from "@/lib/format";
import type { CustomerDetail, ProductDetail } from "@/lib/types";
import { RevokeKey } from "@/components/RevokeKey";
import { revokeKey, setPlan } from "./actions";

export default async function Customer({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ plan_set?: string; key_revoked?: string; error?: string }> }) {
  const { id } = await params;
  const { plan_set, key_revoked, error } = await searchParams;
  let customer: CustomerDetail;
  try {
    customer = await api<CustomerDetail>(`/v1/admin/customers/${encodeURIComponent(id)}`);
  } catch (err) {
    if (err instanceof PlatformError && err.status === 404) notFound();
    throw err;
  }
  const products = await Promise.all(
    customer.subscriptions.map((s) => api<ProductDetail>(`/v1/admin/products/${encodeURIComponent(s.product)}`).catch(() => null)),
  );

  return (
    <>
      <PageHeader title={customer.account.email} lead={customer.account.name ?? undefined} back={{ href: "/customers", label: "Customers" }}>
        {customer.account.role === "operator" && <Badge tone="green">Operator</Badge>}
      </PageHeader>

      {plan_set && (
        <p role="status" className="mb-5 rounded-lg border border-signal/30 bg-signal/5 px-4 py-3 text-sm text-signal">
          Plan changed to {plan_set.split(":")[1]} on {plan_set.split(":")[0]}. No payment was taken.
        </p>
      )}
      {key_revoked && (
        <p role="status" className="mb-5 rounded-lg border border-signal/30 bg-signal/5 px-4 py-3 text-sm text-signal">
          The API key was revoked and no longer works. The customer has been emailed, if email is switched on.
        </p>
      )}
      {error && (
        <p role="alert" className="mb-5 rounded-lg border border-danger/30 bg-danger/5 px-4 py-3 text-sm text-danger">{error}</p>
      )}

      {customer.subscriptions.length === 0 && (
        <Card>
          <Empty>This account has not joined any product yet.</Empty>
        </Card>
      )}

      <div className="space-y-6">
        {customer.subscriptions.map((subscription, index) => {
          const product = products[index];
          const plan = product?.plans.find((p) => p.name === subscription.plan);
          const share = plan ? Math.min(100, Math.round((subscription.usage.month / plan.included) * 100)) : 0;
          return (
            <Card key={subscription.product} title={product?.name ?? subscription.product} action={<PlanBadge plan={subscription.plan} status={subscription.status} />}>
              <div className="grid gap-6 px-5 py-5 lg:grid-cols-3">
                <div>
                  <p className="text-xs font-medium uppercase tracking-wide">Usage this month</p>
                  <p className="mt-2 text-xl font-semibold tabular-nums text-ink">
                    {number(subscription.usage.month)}
                    {plan && <span className="text-sm font-normal text-body"> of {number(plan.included)} {product?.unit}</span>}
                  </p>
                  {plan && (
                    <div className="mt-3 h-2 overflow-hidden rounded-full bg-mist" role="img" aria-label={`${share}% of the included amount used`}>
                      <div className={`h-full rounded-full ${subscription.usage.month > plan.included ? "bg-warn" : "bg-accent"}`} style={{ width: `${share}%` }} />
                    </div>
                  )}
                  <p className="mt-2 text-xs">{number(subscription.usage.day)} today</p>
                </div>
                <dl className="space-y-2 text-sm">
                  <div className="flex justify-between gap-4"><dt>Status</dt><dd className="text-ink">{capitalise(subscription.status.replace("_", " "))}</dd></div>
                  <div className="flex justify-between gap-4"><dt>Billed through</dt><dd className="text-ink">{subscription.provider ? capitalise(subscription.provider) : "—"}</dd></div>
                  <div className="flex justify-between gap-4"><dt>Current period ends</dt><dd className="text-ink">{date(subscription.current_period_end)}</dd></div>
                </dl>
                {product && (
                  <form action={setPlan.bind(null, customer.account.id, subscription.product)} className="rounded-lg bg-mist p-4">
                    <label htmlFor={`plan-${subscription.product}`} className="text-xs font-medium uppercase tracking-wide">Set plan without payment</label>
                    <div className="mt-2 flex gap-2">
                      <select id={`plan-${subscription.product}`} name="plan" defaultValue={subscription.plan} className="min-w-0 flex-1 rounded-lg border border-line bg-white px-3 py-2 text-sm capitalize text-ink">
                        {product.plans.map((p) => (
                          <option key={p.name} value={p.name}>{p.name}</option>
                        ))}
                      </select>
                      <button className="rounded-lg bg-ink px-3.5 py-2 text-sm font-medium text-white hover:bg-ink-soft">Apply</button>
                    </div>
                    <p className="mt-2 text-xs">For a comped account or a correction. It does not start, change or cancel anything at the payment provider.</p>
                  </form>
                )}
              </div>
              <div className="border-t border-line">
                {subscription.keys.length ? (
                  <Table head={["API key", "Starts with", "Created", "Last used", "Expires", ""]}>
                    {subscription.keys.map((key) => (
                      <tr key={key.id}>
                        <td className="px-5 py-3 text-ink">{key.name}</td>
                        <td className="px-5 py-3 font-mono text-xs">{key.prefix}…</td>
                        <td className="px-5 py-3">{date(key.created_at)}</td>
                        <td className="px-5 py-3">{key.last_used_at ? date(key.last_used_at) : "Never"}</td>
                        <td className="px-5 py-3">
                          {!key.expires_at ? "Never" : new Date(key.expires_at) < new Date() ? <span className="text-danger">Expired {date(key.expires_at)}</span> : date(key.expires_at)}
                        </td>
                        <td className="px-5 py-3 text-right">
                          <RevokeKey action={revokeKey.bind(null, customer.account.id, key.id)} />
                        </td>
                      </tr>
                    ))}
                  </Table>
                ) : (
                  <p className="px-5 py-4 text-sm">No active API keys for this product.</p>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      <Card title="Payment history" className="mt-6">
        <EventsTable events={customer.events} showCustomer={false} />
      </Card>

      <Card title="Emails sent to this customer" className="mt-6">
        <EmailsTable emails={customer.emails} showRecipient={false} />
      </Card>
    </>
  );
}
