import { z } from "zod";
import type { BusinessModel } from "./domain.ts";
import { paiseSchema } from "./money.ts";
import { addDays, monthDays, monthSchema } from "./time.ts";

export const GOAL_METRICS = ["store_revenue", "attributed_revenue", "spend", "cost_per_order"] as const;
export type GoalMetric = (typeof GOAL_METRICS)[number];

export type GoalAim = "at_least" | "at_most" | "on_plan";
export type GoalShape = "total" | "ratio";
export type GoalSource = "orders" | "ads";

export type GoalMetricSpec = {
  readonly label: string;
  readonly basis: string;
  readonly unit: "paise" | "count";
  readonly aim: GoalAim;
  readonly shape: GoalShape;
  readonly sources: readonly GoalSource[];
};

export const GOAL_METRIC_SPECS: Readonly<Record<GoalMetric, GoalMetricSpec>> = {
  store_revenue: {
    label: "Store sales",
    basis: "Shopify orders, without cancelled and fully refunded ones.",
    unit: "paise",
    aim: "at_least",
    shape: "total",
    sources: ["orders"],
  },
  attributed_revenue: {
    label: "Marketing sales",
    basis: "Shopify orders matched to a campaign by UTM or coupon.",
    unit: "paise",
    aim: "at_least",
    shape: "total",
    sources: ["orders"],
  },
  spend: {
    label: "Spend",
    basis: "Meta and Google ads plus message fees.",
    unit: "paise",
    aim: "on_plan",
    shape: "total",
    sources: ["ads"],
  },
  cost_per_order: {
    label: "Cost per order",
    basis: "Spend ÷ orders matched to a campaign.",
    unit: "paise",
    aim: "at_most",
    shape: "ratio",
    sources: ["orders", "ads"],
  },
};

export const GOAL_METRICS_BY_MODEL: Readonly<Record<BusinessModel, readonly GoalMetric[]>> = {
  ecommerce: GOAL_METRICS,
  lead_gen: ["spend"],
};

export type GoalValues = Readonly<Partial<Record<GoalMetric, number>>>;
export type GoalReadings = Readonly<Record<GoalMetric, number | null>>;

export const goalMetricSchema = z.enum(GOAL_METRICS);
export const goalValueSchema = paiseSchema.positive();
export const goalChangeSchema = z.object({
  month: monthSchema,
  targets: z.partialRecord(goalMetricSchema, goalValueSchema.nullable()),
});
export type GoalChange = z.output<typeof goalChangeSchema>;

const PACE = {
  onTrackShare: 0.95,
  atRiskShare: 0.8,
  planBand: 0.1,
  atRiskOver: 1.1,
  minDays: 3,
} as const;

export type GoalVerdict =
  "on_track" | "at_risk" | "off_track" | "met" | "missed" | "on_plan" | "over_plan" | "under_plan";

export type GoalPace =
  | { readonly kind: "no_target" }
  | { readonly kind: "no_data" }
  | { readonly kind: "too_early"; readonly expected: number | null }
  | {
      readonly kind: "running";
      readonly verdict: GoalVerdict;
      readonly expected: number | null;
      readonly projected: number;
    }
  | { readonly kind: "closed"; readonly verdict: GoalVerdict };

export type MonthProgress = { readonly elapsedDays: number; readonly totalDays: number };

function planVerdict(ratio: number): GoalVerdict | null {
  if (ratio > 1 + PACE.planBand) return "over_plan";
  return ratio < 1 - PACE.planBand ? "under_plan" : null;
}

function closedVerdict(aim: GoalAim, ratio: number): GoalVerdict {
  switch (aim) {
    case "at_least":
      return ratio >= 1 ? "met" : "missed";
    case "at_most":
      return ratio <= 1 ? "met" : "missed";
    case "on_plan":
      return planVerdict(ratio) ?? "on_plan";
    default: {
      const unreachable: never = aim;
      return unreachable;
    }
  }
}

function shareVerdict(good: boolean, close: boolean): GoalVerdict {
  if (good) return "on_track";
  return close ? "at_risk" : "off_track";
}

function runningVerdict(aim: GoalAim, ratio: number): GoalVerdict {
  switch (aim) {
    case "at_least":
      return shareVerdict(ratio >= PACE.onTrackShare, ratio >= PACE.atRiskShare);
    case "at_most":
      return shareVerdict(ratio <= 1, ratio <= PACE.atRiskOver);
    case "on_plan":
      return planVerdict(ratio) ?? "on_track";
    default: {
      const unreachable: never = aim;
      return unreachable;
    }
  }
}

export function goalPace(input: {
  readonly metric: GoalMetric;
  readonly target: number | null;
  readonly actual: number | null;
  readonly progress: MonthProgress;
}): GoalPace {
  const { target, actual, progress } = input;
  if (target === null) return { kind: "no_target" };
  if (actual === null || progress.elapsedDays <= 0) return { kind: "no_data" };
  const { aim, shape } = GOAL_METRIC_SPECS[input.metric];
  const share = Math.min(1, progress.elapsedDays / progress.totalDays);
  if (share === 1) return { kind: "closed", verdict: closedVerdict(aim, actual / target) };
  const expected = shape === "total" ? Math.round(target * share) : null;
  if (progress.elapsedDays < PACE.minDays) return { kind: "too_early", expected };
  const projected = shape === "total" ? Math.round(actual / share) : actual;
  return { kind: "running", verdict: runningVerdict(aim, projected / target), expected, projected };
}

export type SourceDays = Readonly<Record<GoalSource, string | null>>;

export type MonthCoverage = MonthProgress & { readonly through: string | null };

function newestDay(sources: SourceDays): string | null {
  return Object.values(sources).reduce<string | null>(
    (newest, day) => (day !== null && (newest === null || day > newest) ? day : newest),
    null,
  );
}

export function monthCoverage(input: {
  readonly month: string;
  readonly today: string;
  readonly newest: SourceDays;
}): MonthCoverage {
  const days = monthDays(input.month);
  const newest = newestDay(input.newest);
  const closed = [addDays(input.today, -1), days.to].reduce((first, day) => (day < first ? day : first));
  if (newest === null || newest < days.from || closed < days.from) {
    return { elapsedDays: 0, totalDays: days.count, through: null };
  }
  const through = newest < closed ? newest : closed;
  return { elapsedDays: Number(through.slice(8)), totalDays: days.count, through };
}

export function defaultGoalMonth(today: string, newest: SourceDays): string {
  const day = newestDay(newest);
  const current = today.slice(0, 7);
  return day === null || day.slice(0, 7) >= current ? current : day.slice(0, 7);
}
