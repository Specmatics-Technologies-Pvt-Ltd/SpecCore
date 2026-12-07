export function money(cents: number, currency: string): string {
  return new Intl.NumberFormat("en", {
    style: "currency",
    currency,
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100);
}

/** Revenue can be in more than one currency; they are never added together. */
export function moneyByCurrency(amounts: Record<string, number>): string {
  const parts = Object.entries(amounts).map(([currency, cents]) => money(cents, currency));
  return parts.length ? parts.join(" + ") : money(0, "USD");
}

export const number = (value: number) => new Intl.NumberFormat("en").format(value);

export function date(value: string | null): string {
  if (!value) return "—";
  return new Intl.DateTimeFormat("en", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(value));
}

export function dateTime(value: string): string {
  return `${new Intl.DateTimeFormat("en", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" }).format(new Date(value))} UTC`;
}

export const eventLabels: Record<string, string> = {
  subscription_active: "Subscription started",
  payment_succeeded: "Renewal paid",
  payment_failed: "Payment failed",
  subscription_cancelled: "Subscription ended",
};

export const capitalise = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
