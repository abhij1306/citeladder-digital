import {
  GOAL_METRICS,
  GOAL_METRICS_BY_MODEL,
  monthCoverage,
  type GoalMetric,
  type SourceSpans,
} from "@citeladder/core";
import { describe, expect, it } from "vitest";
import { readGoalForm } from "./goal-form";
import { goalCards, goalFields, goalMonthAllowed, historyRow, staleWarnings } from "./goals";

const full = { first: "2026-01-01", last: "2026-12-15" };

function readings(
  actuals: Partial<Record<GoalMetric, number | null>>,
  spans: SourceSpans = { orders: full, leads: null, spend: full },
) {
  return new Map(
    GOAL_METRICS.map((metric) => [
      metric,
      {
        actual: actuals[metric] ?? null,
        coverage: monthCoverage({ metric, month: "2026-12", today: "2026-12-16", spans }),
      },
    ]),
  );
}

describe("goalCards", () => {
  it("shows progress, where the month is heading and a verdict for each goal that is set", () => {
    const cards = goalCards(
      { store_revenue: 110_000_000, cost_per_order: 60_000 },
      readings({ store_revenue: 60_000_000, cost_per_order: 59_065 }),
    );
    expect(cards.map((card) => [card.label, card.target, card.verdict?.word, card.note])).toEqual([
      ["Store sales", "of ₹11L", "On track", "₹5.3L expected by now, heading for ₹12.4L"],
      ["Cost per order", "of at most ₹600", "On track", "Average so far this month"],
    ]);
    expect(cards[0]?.bar?.expected).toBeCloseTo(15 / 31);
    expect(cards[1]?.bar?.expected).toBeNull();
  });

  it("never shows a missing reading as zero", () => {
    const [spend] = goalCards({ spend: 1_000 }, readings({}));
    expect(spend).toMatchObject({ actual: { kind: "absent" }, verdict: null, bar: null });
    expect(spend?.note).toBe("No data for this month yet");
  });

  it("gives no verdict when the data starts part of the way through the month", () => {
    const late = { orders: { ...full, first: "2026-12-05" }, leads: null, spend: full };
    const [sales] = goalCards({ store_revenue: 1_000 }, readings({ store_revenue: 400 }, late));
    expect(sales).toMatchObject({ verdict: { word: "Part of the month" }, note: "Data starts on 5 Dec 2026" });
    expect(sales?.bar?.expected).toBeNull();
  });
});

describe("historyRow", () => {
  it("does not call a month that is still running met or missed", () => {
    const row = historyRow({
      month: "2026-12",
      targets: { store_revenue: 110_000_000 },
      readings: readings({ store_revenue: 60_000_000 }),
    });
    expect(row.cells[0]?.verdict?.word).toBe("On track");
    expect(row.cells[1]).toMatchObject({ target: null, verdict: null });
  });
});

describe("staleWarnings", () => {
  it("warns only about a stopped source that a goal on screen needs", () => {
    const stopped = { orders: full, leads: null, spend: { ...full, last: "2026-12-10" } };
    expect(staleWarnings(["spend"], stopped)).toEqual([
      "The newest spend data is from 10 Dec 2026. Goals that need it stop at that day.",
    ]);
    expect(staleWarnings(["store_revenue"], stopped)).toEqual([]);
    expect(staleWarnings(["spend"], { orders: full, leads: null, spend: { ...full, last: "2026-12-13" } })).toEqual([]);
    expect(staleWarnings(["spend"], { orders: full, leads: null, spend: null })).toHaveLength(1);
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
    expect(goalFields(GOAL_METRICS_BY_MODEL.ecommerce, { spend: 13_500_050 }).map((field) => field.value)).toEqual([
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
