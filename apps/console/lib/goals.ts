import {
  addMonths,
  defaultGoalMonth,
  display,
  formatInr,
  formatInrCompact,
  formatLocalDate,
  GOAL_METRIC_SPECS,
  GOAL_METRICS_BY_MODEL,
  goalPace,
  LIMITS,
  monthCoverage,
  monthSchema,
  paiseToRupees,
  type BusinessModel,
  type Display,
  type GoalMetric,
  type GoalPace,
  type GoalReadings,
  type GoalValues,
  type GoalVerdict,
  type MonthCoverage,
  type SourceDays,
} from "@citeladder/core";
import {
  goalHistory,
  goalReadings,
  goalTargets,
  newestSourceDays,
  type Database,
  type GoalMonth,
} from "@citeladder/db";
import type { BadgeTone } from "@citeladder/ui";
import { formatCount } from "./insights";

export type Verdict = { readonly tone: BadgeTone; readonly word: string };

const VERDICTS: Readonly<Record<GoalVerdict, Verdict>> = {
  on_track: { tone: "positive", word: "On track" },
  at_risk: { tone: "warning", word: "At risk" },
  off_track: { tone: "negative", word: "Off track" },
  met: { tone: "positive", word: "Met" },
  missed: { tone: "negative", word: "Missed" },
  on_plan: { tone: "positive", word: "On plan" },
  over_plan: { tone: "warning", word: "Over plan" },
  under_plan: { tone: "warning", word: "Under plan" },
};

const longMonth = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", month: "long", year: "numeric" });

export function monthTitle(month: string): string {
  return longMonth.format(new Date(`${month}-01T00:00:00Z`));
}

export function formatGoal(metric: GoalMetric, value: number): string {
  const { unit, shape } = GOAL_METRIC_SPECS[metric];
  if (unit === "count") return formatCount(value);
  return shape === "ratio" ? formatInr(value) : formatInrCompact(value);
}

export type GoalCardView = {
  readonly metric: GoalMetric;
  readonly label: string;
  readonly hint: string;
  readonly actual: Display;
  readonly target: string;
  readonly verdict: Verdict | null;
  readonly note: string;
  readonly bar: { readonly filled: number; readonly expected: number | null } | null;
};

export type GoalField = {
  readonly metric: GoalMetric;
  readonly label: string;
  readonly help: string;
  readonly value: string;
};

export type GoalHistoryRow = {
  readonly month: string;
  readonly title: string;
  readonly cells: readonly {
    readonly metric: GoalMetric;
    readonly actual: Display;
    readonly target: string | null;
    readonly verdict: Verdict | null;
  }[];
};

export type GoalsView = {
  readonly month: string;
  readonly title: string;
  readonly meta: string;
  readonly metrics: readonly GoalMetric[];
  readonly cards: readonly GoalCardView[];
  readonly fields: readonly GoalField[];
  readonly prefilledFrom: string | null;
  readonly warnings: readonly string[];
  readonly months: readonly { readonly month: string; readonly title: string }[];
  readonly history: readonly GoalHistoryRow[];
};

function verdictOf(pace: GoalPace): Verdict | null {
  switch (pace.kind) {
    case "running":
    case "closed":
      return VERDICTS[pace.verdict];
    case "too_early":
      return { tone: "neutral", word: "Too early to tell" };
    case "no_target":
    case "no_data":
      return null;
    default: {
      const unreachable: never = pace;
      return unreachable;
    }
  }
}

function paceNote(metric: GoalMetric, pace: GoalPace): string {
  switch (pace.kind) {
    case "running":
      return pace.expected === null
        ? "Average so far this month"
        : `${formatGoal(metric, pace.expected)} expected by now, heading for ${formatGoal(metric, pace.projected)}`;
    case "too_early":
      return pace.expected === null
        ? "Average so far this month"
        : `${formatGoal(metric, pace.expected)} expected by now`;
    case "closed":
      return "Full month";
    case "no_data":
      return "No data for this month yet";
    case "no_target":
      return "";
    default: {
      const unreachable: never = pace;
      return unreachable;
    }
  }
}

function barOf(input: {
  readonly metric: GoalMetric;
  readonly target: number;
  readonly actual: number | null;
  readonly coverage: MonthCoverage;
}): GoalCardView["bar"] {
  const { metric, target, actual, coverage } = input;
  if (actual === null || coverage.elapsedDays === 0) return null;
  const running = coverage.elapsedDays < coverage.totalDays && GOAL_METRIC_SPECS[metric].shape === "total";
  return {
    filled: Math.min(1, Math.max(0, actual / target)),
    expected: running ? coverage.elapsedDays / coverage.totalDays : null,
  };
}

export function goalCards(input: {
  readonly metrics: readonly GoalMetric[];
  readonly targets: GoalValues;
  readonly readings: GoalReadings;
  readonly coverage: MonthCoverage;
}): GoalCardView[] {
  const { metrics, targets, readings, coverage } = input;
  return metrics.flatMap((metric) => {
    const target = targets[metric];
    if (target === undefined) return [];
    const spec = GOAL_METRIC_SPECS[metric];
    const actual = coverage.elapsedDays === 0 ? null : readings[metric];
    const pace = goalPace({ metric, target, actual, progress: coverage });
    return [
      {
        metric,
        label: spec.label,
        hint: spec.basis,
        actual: display(actual, { format: (value) => formatGoal(metric, value), whenNull: "not_measured" }),
        target: `${spec.aim === "at_most" ? "of at most" : "of"} ${formatGoal(metric, target)}`,
        verdict: verdictOf(pace),
        note: paceNote(metric, pace),
        bar: barOf({ metric, target, actual, coverage }),
      },
    ];
  });
}

export function goalFields(metrics: readonly GoalMetric[], targets: GoalValues): GoalField[] {
  return metrics.map((metric) => {
    const spec = GOAL_METRIC_SPECS[metric];
    const target = targets[metric];
    const shown = target !== undefined && spec.unit === "paise" ? paiseToRupees(target) : target;
    return {
      metric,
      label: spec.unit === "paise" ? `${spec.label} (₹)` : spec.label,
      help: spec.basis,
      value: shown === undefined ? "" : String(shown),
    };
  });
}

const SOURCE_NAMES = { orders: "Shopify order", ads: "ad data" } as const;

export function staleWarnings(metrics: readonly GoalMetric[], newest: SourceDays, through: string | null): string[] {
  if (through === null) return [];
  const limit = LIMITS.connectionFreshDays * 86_400_000;
  const used = (["orders", "ads"] as const).filter((source) =>
    metrics.some((metric) => GOAL_METRIC_SPECS[metric].sources.includes(source)),
  );
  return used.flatMap((source) => {
    const day = newest[source];
    if (day === null) return [`No ${SOURCE_NAMES[source]} has arrived for this client. Check its connections.`];
    if (day >= through || Date.parse(through) - Date.parse(day) <= limit) return [];
    return [`The newest ${SOURCE_NAMES[source]} is from ${formatLocalDate(day)}, so pace may read low.`];
  });
}

function historyRow(metrics: readonly GoalMetric[], row: GoalMonth): GoalHistoryRow {
  return {
    month: row.month,
    title: monthTitle(row.month),
    cells: metrics.map((metric) => {
      const target = row.targets[metric] ?? null;
      const actual = row.readings[metric];
      const pace = goalPace({ metric, target, actual, progress: { elapsedDays: 1, totalDays: 1 } });
      return {
        metric,
        actual: display(actual, { format: (value) => formatGoal(metric, value), whenNull: "not_measured" }),
        target: target === null ? null : formatGoal(metric, target),
        verdict: verdictOf(pace),
      };
    }),
  };
}

function monthChoices(today: string): GoalsView["months"] {
  const current = today.slice(0, 7);
  return Array.from({ length: LIMITS.goalHistoryMonths + LIMITS.goalMonthsAhead + 1 }, (_, index) => {
    const month = addMonths(current, LIMITS.goalMonthsAhead - index);
    return { month, title: monthTitle(month) };
  });
}

function metaOf(title: string, coverage: MonthCoverage): string {
  if (coverage.through === null) return title;
  return coverage.elapsedDays === coverage.totalDays
    ? `${title} · full month`
    : `${title} · day ${coverage.elapsedDays} of ${coverage.totalDays} · data to ${formatLocalDate(coverage.through)}`;
}

export function goalMonthAllowed(month: string, today: string): boolean {
  return monthChoices(today).some((choice) => choice.month === month);
}

export type GoalScope = {
  readonly clientId: string;
  readonly timeZone: string;
  readonly businessModel: BusinessModel;
  readonly today: string;
};

export async function loadGoals(db: Database, scope: GoalScope, requested: string | undefined): Promise<GoalsView> {
  const metrics = GOAL_METRICS_BY_MODEL[scope.businessModel];
  const newest = await newestSourceDays(db, scope);
  const parsed = monthSchema.safeParse(requested);
  const month =
    parsed.success && goalMonthAllowed(parsed.data, scope.today) ? parsed.data : defaultGoalMonth(scope.today, newest);
  const coverage = monthCoverage({ month, today: scope.today, newest });
  const [readings, targets, history] = await Promise.all([
    goalReadings(db, { ...scope, from: `${month}-01`, to: coverage.through ?? `${month}-01` }),
    goalTargets(db, { clientId: scope.clientId, from: addMonths(month, -1), to: month }),
    goalHistory(db, { ...scope, before: month }),
  ]);
  const current = targets.get(month);
  const earlier = targets.get(addMonths(month, -1));
  const title = monthTitle(month);
  return {
    month,
    title,
    meta: metaOf(title, coverage),
    metrics,
    cards: goalCards({ metrics, targets: current ?? {}, readings, coverage }),
    fields: goalFields(metrics, current ?? earlier ?? {}),
    prefilledFrom: current === undefined && earlier !== undefined ? monthTitle(addMonths(month, -1)) : null,
    warnings: staleWarnings(metrics, newest, coverage.through),
    months: monthChoices(scope.today),
    history: history.map((row) => historyRow(metrics, row)),
  };
}
