import { describe, expect, it } from "vitest";
import { checkQuota, overageUnits, type Plan } from "../src/plans";

const free: Plan = { name: "free", included: 100, daily: 25, overage: false };
const pro: Plan = { name: "pro", included: 1000, overage: true, overageCapMultiple: 5 };

describe("checkQuota", () => {
  it("allows usage inside the free plan's monthly and daily limits", () => {
    expect(checkQuota(free, { month: 40, day: 10 }, 15)).toEqual({ allowed: true, overageUnits: 0 });
  });

  it("blocks the free plan at its monthly limit and never bills", () => {
    const decision = checkQuota(free, { month: 99, day: 0 }, 2);
    expect(decision).toMatchObject({ allowed: false, code: "quota_exceeded" });
    expect(checkQuota(free, { month: 99, day: 0 }, 1)).toEqual({ allowed: true, overageUnits: 0 });
  });

  it("blocks the free plan at its daily limit", () => {
    expect(checkQuota(free, { month: 30, day: 24 }, 2)).toMatchObject({ allowed: false, code: "daily_quota_exceeded" });
    expect(checkQuota(free, { month: 30, day: 24 }, 1)).toMatchObject({ allowed: true });
  });

  it("lets a paid plan go past its included amount and counts only the extra as overage", () => {
    expect(checkQuota(pro, { month: 990, day: 0 }, 30)).toEqual({ allowed: true, overageUnits: 20 });
    expect(checkQuota(pro, { month: 1500, day: 0 }, 30)).toEqual({ allowed: true, overageUnits: 30 });
    expect(checkQuota(pro, { month: 100, day: 0 }, 30)).toEqual({ allowed: true, overageUnits: 0 });
  });

  it("stops a paid plan at the safety cap", () => {
    expect(checkQuota(pro, { month: 4990, day: 0 }, 10)).toMatchObject({ allowed: true });
    expect(checkQuota(pro, { month: 4990, day: 0 }, 11)).toMatchObject({ allowed: false, code: "overage_cap_reached" });
  });
});

describe("overageUnits", () => {
  it("is the usage beyond the included amount on paid plans, and zero on free", () => {
    expect(overageUnits(pro, 1250)).toBe(250);
    expect(overageUnits(pro, 800)).toBe(0);
    expect(overageUnits(free, 500)).toBe(0);
  });
});
