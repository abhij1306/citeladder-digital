import { describe, expect, it } from "vitest";
import { defaultGoalMonth, goalChangeSchema, goalPace, monthCoverage, sourcesReach } from "./goals.ts";
import { addMonths, monthDays } from "./time.ts";

const HALF = { elapsedDays: 15, totalDays: 30, startsLate: false };
const FULL = { elapsedDays: 30, totalDays: 30, startsLate: false };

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

  it("gives no verdict when data starts part of the way through the month", () => {
    const progress = { ...FULL, startsLate: true };
    expect(goalPace({ metric: "store_revenue", target: 100, actual: 40, progress })).toEqual({ kind: "part_month" });
  });

  it("gives no verdict without a target, without data or in the first two days", () => {
    const base = { metric: "store_revenue", target: 3000, actual: 10, progress: HALF } as const;
    expect(goalPace({ ...base, target: null })).toEqual({ kind: "no_target" });
    expect(goalPace({ ...base, actual: null })).toEqual({ kind: "no_data" });
    expect(goalPace({ ...base, progress: { elapsedDays: 0, totalDays: 30, startsLate: false } })).toEqual({
      kind: "no_data",
    });
    expect(goalPace({ ...base, progress: { elapsedDays: 2, totalDays: 30, startsLate: false } })).toEqual({
      kind: "too_early",
      expected: 200,
    });
  });
});

describe("monthCoverage", () => {
  const span = (first: string, last: string) => ({ first, last });
  const spans = { orders: span("2026-01-01", "2026-12-18"), leads: null, spend: span("2026-11-12", "2026-12-17") };
  const cover = (metric: "store_revenue" | "spend" | "cost_per_order", month: string, today: string) =>
    monthCoverage({ metric, month, today, spans });
  const none = { elapsedDays: 0, totalDays: 31, startsLate: false, from: null, through: null };

  it("counts days up to yesterday or the newest data, whichever is earlier", () => {
    expect(cover("store_revenue", "2026-12", "2026-12-15")).toMatchObject({ elapsedDays: 14, through: "2026-12-14" });
    expect(cover("store_revenue", "2026-12", "2026-12-23")).toMatchObject({ through: "2026-12-18" });
    expect(cover("store_revenue", "2026-11", "2026-12-23")).toEqual({
      elapsedDays: 30,
      totalDays: 30,
      startsLate: false,
      from: "2026-11-01",
      through: "2026-11-30",
    });
  });

  it("stops a metric at the last day of its own source when that source has stopped", () => {
    const stopped = { ...spans, orders: span("2026-01-01", "2026-12-10") };
    const read = (metric: "store_revenue" | "spend" | "cost_per_order") =>
      monthCoverage({ metric, month: "2026-12", today: "2026-12-23", spans: stopped }).through;
    expect([read("store_revenue"), read("spend"), read("cost_per_order")]).toEqual([
      "2026-12-10",
      "2026-12-17",
      "2026-12-10",
    ]);
  });

  it("covers nothing before the first data, on the first day of a month, ahead of today or without a source", () => {
    expect(cover("spend", "2026-10", "2026-12-23")).toEqual(none);
    expect(cover("store_revenue", "2026-12", "2026-12-01")).toEqual(none);
    expect(cover("store_revenue", "2027-01", "2026-12-23")).toEqual(none);
    expect(
      monthCoverage({
        metric: "cost_per_order",
        month: "2026-12",
        today: "2026-12-23",
        spans: { ...spans, spend: null },
      }),
    ).toEqual(none);
  });

  it("marks a month whose data starts late", () => {
    expect(cover("spend", "2026-11", "2026-12-23")).toMatchObject({ startsLate: true, from: "2026-11-12" });
  });
});

describe("goal months", () => {
  it("opens the current month, or the newest month with data when a sync has stopped", () => {
    const ending = (day: string) => ({ first: "2026-01-01", last: day });
    expect(defaultGoalMonth("2026-12-23", { orders: ending("2026-12-22"), leads: null, spend: null })).toBe("2026-12");
    expect(
      defaultGoalMonth("2026-12-23", { orders: ending("2026-11-30"), leads: null, spend: ending("2026-11-29") }),
    ).toBe("2026-11");
    expect(defaultGoalMonth("2026-12-23", { orders: null, leads: null, spend: null })).toBe("2026-12");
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

describe("sourcesReach", () => {
  const spans = {
    orders: null,
    leads: { first: "2026-11-01", last: "2026-12-10" },
    spend: { first: "2026-11-01", last: "2026-12-12" },
  };

  it("needs every source of a goal to be current, so a late lead upload is not read as fewer leads", () => {
    expect(sourcesReach("spend", spans, "2026-12-12")).toBe(true);
    expect(sourcesReach("leads", spans, "2026-12-11")).toBe(true);
    expect(sourcesReach("leads", spans, "2026-12-12")).toBe(false);
    expect(sourcesReach("cost_per_lead", spans, "2026-12-12")).toBe(false);
    expect(sourcesReach("store_revenue", spans, "2026-12-12")).toBe(false);
  });
});
