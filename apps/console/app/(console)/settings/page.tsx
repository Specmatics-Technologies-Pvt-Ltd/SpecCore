import type { Metadata } from "next";
import { Badge, Card, Empty, PageHeader, Table } from "@/components/ui";
import { api, platformUrl } from "@/lib/api";
import { sendTest } from "./actions";
import { capitalise, money } from "@/lib/format";
import type { Settings } from "@/lib/types";

export const metadata: Metadata = { title: "Settings" };

const identityNames: Record<string, string> = { workos: "WorkOS", oidc: "OpenID Connect", dev: "Development sign-in" };

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ test?: string; error?: string }> }) {
  const { test, error } = await searchParams;
  const settings = await api<Settings>("/v1/admin/settings");
  const { identity, billing } = settings;
  return (
    <>
      <PageHeader title="Settings" lead="How this platform is configured. These are set through environment variables on the platform service and shown here read-only." />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Sign-in">
          <div className="space-y-3 px-5 py-5 text-sm">
            <p className="flex items-center gap-2">
              <span className="font-medium text-ink">{identityNames[identity.provider] ?? identity.provider}</span>
              {identity.safe_for_production ? <Badge tone="green">Configured</Badge> : <Badge tone="danger">Local use only</Badge>}
            </p>
            {!identity.safe_for_production && (
              <p>Anyone can sign in as any email. Set IDENTITY_PROVIDER to workos or oidc before this is reachable from the internet.</p>
            )}
            <p>Operators: {settings.operators.length ? settings.operators.join(", ") : "none set (OPERATOR_EMAILS)"}</p>
          </div>
        </Card>

        <Card title="Payments">
          <div className="space-y-3 px-5 py-5 text-sm">
            <p className="flex items-center gap-2">
              <span className="font-medium text-ink">{billing.provider ? capitalise(billing.provider) : "Switched off"}</span>
              {billing.provider ? <Badge tone="green">Configured</Badge> : <Badge tone="warn">Paid plans cannot be bought</Badge>}
            </p>
            {billing.webhook_path && (
              <p>
                Point {capitalise(billing.provider!)} webhooks at the public address of this path:
                <code className="mt-1.5 block break-all rounded-md bg-mist px-2.5 py-1.5 font-mono text-xs text-ink">{platformUrl}{billing.webhook_path}</code>
              </p>
            )}
          </div>
        </Card>

        <Card title="Email" className="lg:col-span-2">
          <div className="space-y-3 px-5 py-5 text-sm">
            <p className="flex items-center gap-2">
              <span className="font-medium text-ink">{settings.email.provider ? capitalise(settings.email.provider) : "Switched off"}</span>
              {settings.email.provider === "log" ? (
                <Badge tone="warn">Emails are written to the log, not sent</Badge>
              ) : settings.email.provider ? (
                <Badge tone="green">Configured</Badge>
              ) : (
                <Badge tone="warn">Customers get no payment emails</Badge>
              )}
            </p>
            {settings.email.from && settings.email.provider !== "log" && <p>Sent from <span className="font-mono text-xs text-ink">{settings.email.from}</span></p>}
            <p>Customers are emailed when they join a product, when an API key is created, when a subscription starts, renews, fails to renew or ends, and when they pass 80% and 100% of the amount their plan includes.</p>
            {settings.email.provider && (
              <form action={sendTest} className="flex flex-wrap items-center gap-3 pt-1">
                <button className="rounded-lg bg-ink px-3.5 py-2 text-sm font-medium text-white hover:bg-ink-soft">Send test email to me</button>
                {test && <span role="status" className="text-signal">Sent to {test}. Check your inbox.</span>}
                {error && <span role="alert" className="text-danger">{error}</span>}
              </form>
            )}
          </div>
        </Card>

        <Card title="Paid plans at the payment provider" className="lg:col-span-2">
          {billing.plans.length ? (
            <Table head={["Product", "Plan", { label: "Price a month", right: true }, "Status"]}>
              {billing.plans.map((plan) => (
                <tr key={`${plan.product}/${plan.plan}`}>
                  <td className="px-5 py-3 text-ink">{plan.product}</td>
                  <td className="px-5 py-3 capitalize">{plan.plan}</td>
                  <td className="px-5 py-3 text-right tabular-nums">{money(plan.price_cents, plan.currency)}</td>
                  <td className="px-5 py-3">
                    {plan.ready ? <Badge tone="green">Ready to sell</Badge> : <Badge tone="warn">Needs a plan id at the provider (run billing:setup)</Badge>}
                  </td>
                </tr>
              ))}
            </Table>
          ) : (
            <Empty>No paid plans are registered.</Empty>
          )}
        </Card>

        <Card title="Sites allowed to use sign-in and checkout" className="lg:col-span-2">
          <ul className="space-y-1.5 px-5 py-5 font-mono text-xs text-ink">
            {settings.allowed_origins.length ? settings.allowed_origins.map((origin) => <li key={origin}>{origin}</li>) : <li className="font-sans text-sm text-body">None set (ALLOWED_ORIGINS).</li>}
          </ul>
        </Card>
      </div>
    </>
  );
}
