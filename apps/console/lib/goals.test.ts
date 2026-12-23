import { GOAL_METRICS, monthCoverage } from "@citeladder/core";
import { describe, expect, it } from "vitest";
import { readGoalForm } from "./goal-form";
import { goalCards, goalFields, goalMonthAllowed, staleWarnings } from "./goals";

const readings = {
  store_revenue: 60_000_000,
  attributed_revenue: 20_000_000,
  spend: null,
  cost_per_order: 59_065,
} as const;
const newest = { orders: "2026-12-15", ads: "2026-12-15" };
const running = monthCoverage({ month: "2026-12", today: "2026-12-16", newest });

describe("goalCards", () => {
  it("shows progress, where the month is heading and a verdict for each goal that is set", () => {
    const cards = goalCards({
      metrics: GOAL_METRICS,
      targets: { store_revenue: 110_000_000, cost_per_order: 60_000 },
      readings,
      coverage: running,
    });
    expect(cards.map((card) => [card.label, card.target, card.verdict?.word, card.note])).toEqual([
      ["Store sales", "of ₹11L", "On track", "₹5.3L expected by now, heading for ₹12.4L"],
      ["Cost per order", "of at most ₹600", "On track", "Average so far this month"],
    ]);
    expect(cards[0]?.bar?.expected).toBeCloseTo(15 / 31);
    expect(cards[1]?.bar?.expected).toBeNull();
  });

  it("never shows a missing reading or a month without data as zero", () => {
    const [spend] = goalCards({ metrics: GOAL_METRICS, targets: { spend: 1_000 }, readings, coverage: running });
    expect(spend).toMatchObject({ actual: { kind: "absent" }, verdict: null, bar: null });
    const empty = { elapsedDays: 0, totalDays: 31, through: null };
    const [sales] = goalCards({
      metrics: GOAL_METRICS,
      targets: { store_revenue: 1_000 },
      readings: { ...readings, store_revenue: 0 },
      coverage: empty,
    });
    expect(sales).toMatchObject({ actual: { kind: "absent" }, verdict: null, note: "No data for this month yet" });
  });
});

describe("staleWarnings", () => {
  it("warns when one source has stopped while the other is fresh", () => {
    expect(staleWarnings(GOAL_METRICS, { orders: "2026-12-15", ads: "2026-12-10" }, "2026-12-15")).toEqual([
      "The newest ad data is from 10 Dec 2026, so pace may read low.",
    ]);
    expect(staleWarnings(GOAL_METRICS, { orders: "2026-12-15", ads: "2026-12-13" }, "2026-12-15")).toEqual([]);
    expect(staleWarnings(GOAL_METRICS, { orders: "2026-12-15", ads: null }, "2026-12-15")).toHaveLength(1);
    expect(staleWarnings(["spend"], { orders: null, ads: "2026-12-15" }, "2026-12-15")).toEqual([]);
  });
});

describe("the goal form", () => {
  it("reads rupees with Indian grouping into paise and an empty field as no goal", () => {
    expect(readGoalForm({ store_revenue: "₹11,00,000", spend: " 1,35,000.50 ", attributed_revenue: "" })).toEqual({
      kind: "ready",
      targets: { store_revenue: 110_000_000, attributed_revenue: null, spend: 13_500_050 },
    });
  });

  it("names every field that is not an amount above zero", () => {
    expect(readGoalForm({ store_revenue: "11L", spend: "0", cost_per_order: "-5" })).toEqual({
      kind: "invalid",
      metrics: ["store_revenue", "spend", "cost_per_order"],
    });
  });

  it("fills in what is already set, in rupees", () => {
    expect(goalFields(GOAL_METRICS, { spend: 13_500_050 }).map((field) => field.value)).toEqual([
      "",
      "",
      "135000.5",
      "",
    ]);
  });

  it("takes goals from six months back to three months ahead", () => {
    expect(["2026-05", "2026-06", "2027-03", "2027-04"].map((month) => goalMonthAllowed(month, "2026-12-23"))).toEqual([
      false,
      true,
      true,
      false,
    ]);
  });
});
