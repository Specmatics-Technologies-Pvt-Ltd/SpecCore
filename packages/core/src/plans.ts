/**
 * Usage plans shared by every product. A product defines its own catalogue (how many units
 * each plan includes); the rules for applying a plan live here so they behave the same everywhere.
 *
 * The model follows Resend: a free plan with a monthly and a daily cap that never bills,
 * and paid plans that include a monthly amount and bill extra units on top.
 */
export interface Plan {
  name: string;
  /** Units included each calendar month. */
  included: number;
  /** Optional cap per calendar day (UTC). Used on the free plan to limit abuse. */
  daily?: number;
  /** When true, usage beyond `included` is allowed and billed as overage. */
  overage: boolean;
  /** Hard ceiling as a multiple of `included`, so a runaway script cannot run up an unlimited bill. */
  overageCapMultiple?: number;
}

export type QuotaDecision =
  | { allowed: true; overageUnits: number }
  | { allowed: false; code: "quota_exceeded" | "daily_quota_exceeded" | "overage_cap_reached"; message: string };

/** Decides whether `units` more may be used, and how many of them would be billed as overage. */
export function checkQuota(plan: Plan, used: { month: number; day: number }, units: number, unit = "pages"): QuotaDecision {
  const after = used.month + units;
  if (after > plan.included) {
    if (!plan.overage) {
      return {
        allowed: false,
        code: "quota_exceeded",
        message: `This request needs ${units} ${unit}, but only ${Math.max(0, plan.included - used.month)} of ${plan.included} ${unit} remain this month on the ${plan.name} plan.`,
      };
    }
    const cap = plan.included * (plan.overageCapMultiple ?? 5);
    if (after > cap) {
      return {
        allowed: false,
        code: "overage_cap_reached",
        message: `This request would take you past ${cap} ${unit} this month, the safety limit on the ${plan.name} plan. Contact us to raise it.`,
      };
    }
  }
  if (plan.daily !== undefined && used.day + units > plan.daily) {
    return {
      allowed: false,
      code: "daily_quota_exceeded",
      message: `This request needs ${units} ${unit}, but only ${Math.max(0, plan.daily - used.day)} of ${plan.daily} ${unit} remain today on the ${plan.name} plan. The daily limit resets at midnight UTC.`,
    };
  }
  return { allowed: true, overageUnits: Math.max(0, after - Math.max(plan.included, used.month)) };
}

/** Units beyond the included amount for a month's total usage. This is what gets billed as overage. */
export function overageUnits(plan: Plan, usedThisMonth: number): number {
  return plan.overage ? Math.max(0, usedThisMonth - plan.included) : 0;
}
