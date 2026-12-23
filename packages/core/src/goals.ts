import { z } from "zod";
import type { BusinessModel } from "./domain.ts";
import { LIMITS } from "./limits.ts";
import { formatInr, formatInrCompact, paiseSchema } from "./money.ts";
import { addDays, monthDays, monthSchema } from "./time.ts";

export const GOAL_METRICS = [
  "store_revenue",
  "attributed_revenue",
  "leads",
  "qualified_leads",
  "customers",
  "spend",
  "cost_per_order",
  "cost_per_lead",
  "cost_per_qualified_lead",
] as const;
export type GoalMetric = (typeof GOAL_METRICS)[number];

export type GoalAim = "at_least" | "at_most" | "on_plan";
export type GoalShape = "total" | "ratio";
export const GOAL_SOURCES = ["orders", "leads", "spend"] as const;
export type GoalSource = (typeof GOAL_SOURCES)[number];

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
    sources: ["spend"],
  },
  cost_per_order: {
    label: "Cost per order",
    basis: "Spend ÷ orders matched to a campaign.",
    unit: "paise",
    aim: "at_most",
    shape: "ratio",
    sources: ["orders", "spend"],
  },
  leads: {
    label: "Leads",
    basis: "Leads created in the month, from every source.",
    unit: "count",
    aim: "at_least",
    shape: "total",
    sources: ["leads"],
  },
  qualified_leads: {
    label: "Qualified leads",
    basis: "Leads created in the month that are qualified today, so a recent month keeps rising.",
    unit: "count",
    aim: "at_least",
    shape: "total",
    sources: ["leads"],
  },
  customers: {
    label: "Customers won",
    basis: "Leads created in the month that have been won by today, so a recent month keeps rising.",
    unit: "count",
    aim: "at_least",
    shape: "total",
    sources: ["leads"],
  },
  cost_per_lead: {
    label: "Cost per lead",
    basis: "Spend ÷ leads matched to a channel.",
    unit: "paise",
    aim: "at_most",
    shape: "ratio",
    sources: ["leads", "spend"],
  },
  cost_per_qualified_lead: {
    label: "Cost per qualified lead",
    basis: "Spend ÷ qualified leads matched to a channel. A recent month keeps falling as its leads qualify.",
    unit: "paise",
    aim: "at_most",
    shape: "ratio",
    sources: ["leads", "spend"],
  },
};

export const GOAL_METRICS_BY_MODEL: Readonly<Record<BusinessModel, readonly GoalMetric[]>> = {
  ecommerce: ["store_revenue", "attributed_revenue", "spend", "cost_per_order"],
  lead_gen: ["leads", "qualified_leads", "customers", "spend", "cost_per_lead", "cost_per_qualified_lead"],
};

const count = new Intl.NumberFormat("en-IN");

export function formatGoal(metric: GoalMetric, value: number): string {
  const { unit, shape } = GOAL_METRIC_SPECS[metric];
  if (unit === "count") return count.format(value);
  return shape === "ratio" ? formatInr(value) : formatInrCompact(value);
}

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
  | { readonly kind: "part_month" }
  | { readonly kind: "too_early"; readonly expected: number | null }
  | {
      readonly kind: "running";
      readonly verdict: GoalVerdict;
      readonly expected: number | null;
      readonly projected: number;
    }
  | { readonly kind: "closed"; readonly verdict: GoalVerdict };

export type MonthProgress = {
  readonly elapsedDays: number;
  readonly totalDays: number;
  readonly startsLate: boolean;
};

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
  if (progress.startsLate) return { kind: "part_month" };
  const { aim, shape } = GOAL_METRIC_SPECS[input.metric];
  const share = Math.min(1, progress.elapsedDays / progress.totalDays);
  if (share === 1) return { kind: "closed", verdict: closedVerdict(aim, actual / target) };
  const expected = shape === "total" ? Math.round(target * share) : null;
  if (progress.elapsedDays < PACE.minDays) return { kind: "too_early", expected };
  const projected = shape === "total" ? Math.round(actual / share) : actual;
  return { kind: "running", verdict: runningVerdict(aim, projected / target), expected, projected };
}

export type SourceSpan = { readonly first: string; readonly last: string } | null;
export type SourceSpans = Readonly<Record<GoalSource, SourceSpan>>;

export type MonthCoverage = MonthProgress & { readonly from: string | null; readonly through: string | null };

function earlier(left: string, right: string): string {
  return left < right ? left : right;
}

function later(left: string, right: string): string {
  return left > right ? left : right;
}

function newestDay(spans: SourceSpans): string | null {
  return Object.values(spans).reduce<string | null>(
    (newest, span) => (span === null ? newest : later(newest ?? "", span.last)),
    null,
  );
}

export function sourceStopped(span: SourceSpan, spans: SourceSpans): boolean {
  const newest = newestDay(spans);
  return span !== null && newest !== null && span.last < addDays(newest, -LIMITS.connectionFreshDays);
}

export function sourcesReach(metric: GoalMetric, spans: SourceSpans, day: string): boolean {
  const oldest = addDays(day, -LIMITS.alertGoalSourceLagDays);
  return GOAL_METRIC_SPECS[metric].sources.every((source) => (spans[source]?.last ?? "") >= oldest);
}

function spanOf(metric: GoalMetric, spans: SourceSpans): SourceSpan {
  const newest = newestDay(spans);
  return GOAL_METRIC_SPECS[metric].sources.reduce<SourceSpan>(
    (whole, source) => {
      const span = spans[source];
      if (whole === null || span === null || newest === null) return null;
      return {
        first: later(whole.first, span.first),
        last: earlier(whole.last, sourceStopped(span, spans) ? span.last : newest),
      };
    },
    { first: "", last: newest ?? "" },
  );
}

export function monthCoverage(input: {
  readonly metric: GoalMetric;
  readonly month: string;
  readonly today: string;
  readonly spans: SourceSpans;
}): MonthCoverage {
  const days = monthDays(input.month);
  const span = spanOf(input.metric, input.spans);
  const through = span === null ? "" : earlier(earlier(addDays(input.today, -1), days.to), span.last);
  if (span === null || through < days.from || span.first > through) {
    return { elapsedDays: 0, totalDays: days.count, startsLate: false, from: null, through: null };
  }
  const from = later(days.from, span.first);
  return {
    elapsedDays: Number(through.slice(8)),
    totalDays: days.count,
    startsLate: from > days.from,
    from,
    through,
  };
}

export function defaultGoalMonth(today: string, spans: SourceSpans): string {
  const day = newestDay(spans);
  const current = today.slice(0, 7);
  return day === null || day.slice(0, 7) >= current ? current : day.slice(0, 7);
}
