import Link from "next/link";
import type { ReactNode } from "react";
import { number } from "@/lib/format";
import type { UsageDay } from "@/lib/types";

export function Logo({ dark = false }: { dark?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <svg width="28" height="28" viewBox="0 0 30 30" aria-hidden="true">
        <rect width="30" height="30" rx="7" fill="#0f62fe" />
        <rect x="7" y="7" width="7" height="7" rx="1.5" fill="#fff" />
        <rect x="16" y="7" width="7" height="7" rx="1.5" fill="#fff" opacity=".55" />
        <rect x="7" y="16" width="7" height="7" rx="1.5" fill="#fff" opacity=".55" />
        <rect x="16" y="16" width="7" height="7" rx="1.5" fill="#fff" />
      </svg>
      <span className={`text-[15px] font-semibold tracking-tight ${dark ? "text-white" : "text-ink"}`}>
        Spec<span className={dark ? "text-white/60" : "text-body"}>Core</span>
      </span>
    </span>
  );
}

export function PageHeader({ title, lead, back, children }: { title: string; lead?: string; back?: { href: string; label: string }; children?: ReactNode }) {
  return (
    <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div>
        {back && (
          <Link href={back.href} className="mb-2 inline-block text-sm text-accent hover:text-accent-dark">
            ← {back.label}
          </Link>
        )}
        <h1 className="text-2xl font-semibold">{title}</h1>
        {lead && <p className="mt-1 max-w-2xl text-sm">{lead}</p>}
      </div>
      {children}
    </header>
  );
}

export function Card({ title, action, children, className = "" }: { title?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-line bg-white ${className}`}>
      {title && (
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <h2 className="text-sm font-semibold">{title}</h2>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function Stat({ label, value, note, tone }: { label: string; value: string; note?: string; tone?: "warn" }) {
  return (
    <div className="rounded-xl border border-line bg-white px-5 py-4">
      <p className="text-xs font-medium uppercase tracking-wide text-body">{label}</p>
      <p className={`mt-2 text-2xl font-semibold ${tone === "warn" ? "text-warn" : "text-ink"}`}>{value}</p>
      {note && <p className="mt-1 text-xs">{note}</p>}
    </div>
  );
}

const tones = {
  neutral: "bg-mist text-body",
  blue: "bg-accent/10 text-accent-dark",
  green: "bg-signal/10 text-signal",
  warn: "bg-warn/10 text-warn",
  danger: "bg-danger/10 text-danger",
};

export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: keyof typeof tones }) {
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${tones[tone]}`}>{children}</span>;
}

export function PlanBadge({ plan, status }: { plan: string; status?: string }) {
  if (status === "past_due") return <Badge tone="warn">{plan} · payment failed</Badge>;
  return <Badge tone={plan === "free" ? "neutral" : "blue"}>{plan}</Badge>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="px-5 py-10 text-center text-sm">{children}</p>;
}

export function Table({ head, children }: { head: Array<string | { label: string; right?: boolean }>; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-line text-xs uppercase tracking-wide text-body">
            {head.map((cell) => {
              const { label, right } = typeof cell === "string" ? { label: cell, right: false } : cell;
              return (
                <th key={label} scope="col" className={`px-5 py-2.5 font-medium ${right ? "text-right" : ""}`}>
                  {label}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">{children}</tbody>
      </table>
    </div>
  );
}

/** Daily usage as bars. Each bar carries its exact value for hover and for screen readers. */
export function UsageChart({ data, unit }: { data: UsageDay[]; unit: string }) {
  const width = 720;
  const height = 180;
  const pad = { top: 12, right: 8, bottom: 24, left: 44 };
  const max = Math.max(1, ...data.map((d) => d.units));
  const top = Math.max(2, niceCeil(max)); // at least 2 so the axis never repeats a label
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const step = innerW / data.length;
  const total = data.reduce((sum, d) => sum + d.units, 0);
  const label = (day: string) => new Intl.DateTimeFormat("en", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));

  if (total === 0) return <Empty>No {unit} used in the last {data.length} days.</Empty>;

  return (
    <div className="px-5 py-4">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full" role="img" aria-label={`${number(total)} ${unit} used over the last ${data.length} days`}>
        {[0, 0.5, 1].map((fraction) => {
          const y = pad.top + innerH * (1 - fraction);
          return (
            <g key={fraction}>
              <line x1={pad.left} x2={width - pad.right} y1={y} y2={y} stroke="#dfe5ec" strokeWidth="1" />
              <text x={pad.left - 8} y={y + 4} textAnchor="end" fontSize="11" fill="#43536a">
                {number(Math.round(top * fraction))}
              </text>
            </g>
          );
        })}
        {data.map((d, i) => {
          const h = (d.units / top) * innerH;
          return (
            <rect
              key={d.day}
              className="bar"
              style={{ animationDelay: `${i * 12}ms` }}
              x={pad.left + i * step + step * 0.15}
              y={pad.top + innerH - h}
              width={step * 0.7}
              height={Math.max(h, d.units ? 1.5 : 0)}
              rx="2"
              fill="#0f62fe"
            >
              <title>{`${label(d.day)}: ${number(d.units)} ${unit}`}</title>
            </rect>
          );
        })}
        {[0, Math.floor(data.length / 2), data.length - 1].map((i) => (
          <text key={i} x={pad.left + i * step + step / 2} y={height - 6} textAnchor={i === 0 ? "start" : i === data.length - 1 ? "end" : "middle"} fontSize="11" fill="#43536a">
            {label(data[i].day)}
          </text>
        ))}
      </svg>
    </div>
  );
}

function niceCeil(value: number): number {
  const magnitude = 10 ** Math.floor(Math.log10(value));
  for (const multiple of [1, 2, 5, 10]) if (value <= multiple * magnitude) return multiple * magnitude;
  return 10 * magnitude;
}
