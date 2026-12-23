import { describe, expect, it } from "vitest";
import { defaultGoalMonth, goalChangeSchema, goalPace, monthCoverage } from "./goals.ts";
import { addMonths, monthDays } from "./time.ts";

const HALF = { elapsedDays: 15, totalDays: 30 };
const FULL = { elapsedDays: 30, totalDays: 30 };

describe("goalPace", () => {
  it.each([
    [50, "on_track"],
    [48, "on_track"],
    [45, "at_risk"],
    [39, "off_track"],
  ] as const)("reads sales of %i halfway to a goal of 100 as %s", (actual, verdict) => {
    expect(goalPace({ metric: "attributed_revenue", target: 100, actual, progress: HALF })).toEqual({
      kind: "running",
      verdict,
      expected: 50,
      projected: actual * 2,
    });
  });

  it.each([
    [50, "on_track"],
    [60, "over_plan"],
    [40, "under_plan"],
  ] as const)("reads spend of %i halfway through a plan of 100 as %s", (actual, verdict) => {
    expect(goalPace({ metric: "spend", target: 100, actual, progress: HALF })).toMatchObject({ verdict });
  });

  it.each([
    [100, "on_track"],
    [109, "at_risk"],
    [111, "off_track"],
  ] as const)("does not scale a cost per order of %i by the days left", (actual, verdict) => {
    expect(goalPace({ metric: "cost_per_order", target: 100, actual, progress: HALF })).toEqual({
      kind: "running",
      verdict,
      expected: null,
      projected: actual,
    });
  });

  it("closes a full month as met or missed", () => {
    const closed = (metric: "store_revenue" | "cost_per_order" | "spend", actual: number) =>
      goalPace({ metric, target: 100, actual, progress: FULL });
    expect(closed("store_revenue", 99)).toEqual({ kind: "closed", verdict: "missed" });
    expect(closed("store_revenue", 100)).toEqual({ kind: "closed", verdict: "met" });
    expect(closed("cost_per_order", 101)).toEqual({ kind: "closed", verdict: "missed" });
    expect(closed("spend", 105)).toEqual({ kind: "closed", verdict: "on_plan" });
    expect(closed("spend", 111)).toEqual({ kind: "closed", verdict: "over_plan" });
  });

  it("gives no verdict without a target, without data or in the first two days", () => {
    const base = { metric: "store_revenue", target: 3000, actual: 10, progress: HALF } as const;
    expect(goalPace({ ...base, target: null })).toEqual({ kind: "no_target" });
    expect(goalPace({ ...base, actual: null })).toEqual({ kind: "no_data" });
    expect(goalPace({ ...base, progress: { elapsedDays: 0, totalDays: 30 } })).toEqual({ kind: "no_data" });
    expect(goalPace({ ...base, progress: { elapsedDays: 2, totalDays: 30 } })).toEqual({
      kind: "too_early",
      expected: 200,
    });
  });
});

describe("monthCoverage", () => {
  const newest = { orders: "2026-12-18", ads: "2026-12-17" };

  it("counts days up to yesterday or the newest data, whichever is earlier", () => {
    expect(monthCoverage({ month: "2026-12", today: "2026-12-15", newest })).toEqual({
      elapsedDays: 14,
      totalDays: 31,
      through: "2026-12-14",
    });
    expect(monthCoverage({ month: "2026-12", today: "2026-12-23", newest })).toMatchObject({ through: "2026-12-18" });
    expect(monthCoverage({ month: "2026-11", today: "2026-12-23", newest })).toEqual({
      elapsedDays: 30,
      totalDays: 30,
      through: "2026-11-30",
    });
  });

  it("covers nothing for a month with no data, on its first day or ahead of today", () => {
    const none = { elapsedDays: 0, totalDays: 31, through: null };
    expect(monthCoverage({ month: "2026-12", today: "2026-12-01", newest })).toEqual(none);
    expect(monthCoverage({ month: "2027-01", today: "2026-12-23", newest })).toEqual(none);
    expect(monthCoverage({ month: "2026-12", today: "2026-12-23", newest: { orders: null, ads: null } })).toEqual(none);
  });
});

describe("goal months", () => {
  it("opens the current month, or the newest month with data when a sync has stopped", () => {
    expect(defaultGoalMonth("2026-12-23", { orders: "2026-12-22", ads: null })).toBe("2026-12");
    expect(defaultGoalMonth("2026-12-23", { orders: "2026-11-30", ads: "2026-11-29" })).toBe("2026-11");
    expect(defaultGoalMonth("2026-12-23", { orders: null, ads: null })).toBe("2026-12");
  });

  it("steps across years and knows month lengths", () => {
    expect([addMonths("2026-12", 1), addMonths("2026-01", -1), addMonths("2026-03", -14)]).toEqual([
      "2027-01",
      "2025-12",
      "2025-01",
    ]);
    expect(monthDays("2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29", count: 29 });
  });

  it("accepts whole positive amounts and null to clear, and refuses unknown metrics", () => {
    expect(goalChangeSchema.safeParse({ month: "2026-12", targets: { spend: 1, store_revenue: null } }).success).toBe(
      true,
    );
    expect(goalChangeSchema.safeParse({ month: "2026-12", targets: { spend: 0 } }).success).toBe(false);
    expect(goalChangeSchema.safeParse({ month: "2026-12", targets: { clicks: 5 } }).success).toBe(false);
  });
});
