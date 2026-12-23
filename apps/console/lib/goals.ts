import {
  addMonths,
  defaultGoalMonth,
  display,
  formatInr,
  formatInrCompact,
  formatLocalDate,
  GOAL_METRIC_SPECS,
  GOAL_METRICS_BY_MODEL,
  GOAL_SOURCES,
  goalPace,
  LIMITS,
  monthSchema,
  paiseToRupees,
  sourceStopped,
  type BusinessModel,
  type Display,
  type GoalMetric,
  type GoalPace,
  type GoalValues,
  type GoalVerdict,
  type MonthCoverage,
  type SourceSpans,
} from "@citeladder/core";
import { goalMonth, goalTargets, sourceSpans, type Database, type GoalMonth } from "@citeladder/db";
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
    case "part_month":
      return { tone: "neutral", word: "Part of the month" };
    case "no_target":
    case "no_data":
      return null;
    default: {
      const unreachable: never = pace;
      return unreachable;
    }
  }
}

function paceNote(metric: GoalMetric, pace: GoalPace, coverage: MonthCoverage): string {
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
    case "part_month":
      return coverage.from === null ? "" : `Data starts on ${formatLocalDate(coverage.from)}`;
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
  const running =
    !coverage.startsLate && coverage.elapsedDays < coverage.totalDays && GOAL_METRIC_SPECS[metric].shape === "total";
  return {
    filled: Math.min(1, Math.max(0, actual / target)),
    expected: running ? coverage.elapsedDays / coverage.totalDays : null,
  };
}

export function goalCards(targets: GoalValues, readings: GoalMonth): GoalCardView[] {
  return [...readings].flatMap(([metric, { actual, coverage }]) => {
    const target = targets[metric];
    if (target === undefined) return [];
    const spec = GOAL_METRIC_SPECS[metric];
    const pace = goalPace({ metric, target, actual, progress: coverage });
    return [
      {
        metric,
        label: spec.label,
        hint: spec.basis,
        actual: display(actual, { format: (value) => formatGoal(metric, value), whenNull: "not_measured" }),
        target: `${spec.aim === "at_most" ? "of at most" : "of"} ${formatGoal(metric, target)}`,
        verdict: verdictOf(pace),
        note: paceNote(metric, pace, coverage),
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

export const SOURCE_NAMES = { orders: "Shopify order", leads: "lead", spend: "spend data" } as const;

export function staleWarnings(metrics: readonly GoalMetric[], spans: SourceSpans): string[] {
  const used = GOAL_SOURCES.filter((source) =>
    metrics.some((metric) => GOAL_METRIC_SPECS[metric].sources.includes(source)),
  );
  return used.flatMap((source) => {
    const span = spans[source];
    if (span === null) return [`No ${SOURCE_NAMES[source]} has arrived for this client. Check its connections.`];
    if (!sourceStopped(span, spans)) return [];
    return [
      `The newest ${SOURCE_NAMES[source]} is from ${formatLocalDate(span.last)}. Goals that need it stop at that day.`,
    ];
  });
}

type HistoryInput = { readonly month: string; readonly targets: GoalValues; readonly readings: GoalMonth };

export function historyRow({ month, targets, readings }: HistoryInput): GoalHistoryRow {
  return {
    month,
    title: monthTitle(month),
    cells: [...readings].map(([metric, { actual, coverage }]) => {
      const target = targets[metric] ?? null;
      return {
        metric,
        actual: display(actual, { format: (value) => formatGoal(metric, value), whenNull: "not_measured" }),
        target: target === null ? null : formatGoal(metric, target),
        verdict: verdictOf(goalPace({ metric, target, actual, progress: coverage })),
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

function metaOf(title: string, readings: GoalMonth): string {
  const [first, ...rest] = [...readings.values()].map((reading) => reading.coverage);
  const coverage = rest.reduce((best, next) => (next.elapsedDays > (best?.elapsedDays ?? 0) ? next : best), first);
  if (coverage === undefined || coverage.through === null) return title;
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

function forMetrics(metrics: readonly GoalMetric[], readings: GoalMonth): GoalMonth {
  return new Map([...readings].filter(([metric]) => metrics.includes(metric)));
}

export async function loadGoals(db: Database, scope: GoalScope, requested: string | undefined): Promise<GoalsView> {
  const metrics = GOAL_METRICS_BY_MODEL[scope.businessModel];
  const spans = await sourceSpans(db, scope);
  const parsed = monthSchema.safeParse(requested);
  const month =
    parsed.success && goalMonthAllowed(parsed.data, scope.today) ? parsed.data : defaultGoalMonth(scope.today, spans);
  const targets = await goalTargets(db, {
    clientId: scope.clientId,
    from: addMonths(month, -LIMITS.goalHistoryMonths),
    to: month,
  });
  const read = async (each: string) => forMetrics(metrics, await goalMonth(db, { ...scope, month: each, spans }));
  const past = [...targets]
    .filter(([each]) => each < month && goalMonthAllowed(each, scope.today))
    .sort(([left], [right]) => right.localeCompare(left));
  const [readings, history] = await Promise.all([
    read(month),
    Promise.all(past.map(async ([each, set]) => ({ month: each, targets: set, readings: await read(each) }))),
  ]);
  const current = targets.get(month);
  const previous = targets.get(addMonths(month, -1));
  const title = monthTitle(month);
  const cards = goalCards(current ?? {}, readings);
  return {
    month,
    title,
    meta: metaOf(title, readings),
    metrics,
    cards,
    fields: goalFields(metrics, current ?? previous ?? {}),
    prefilledFrom: current === undefined && previous !== undefined ? monthTitle(addMonths(month, -1)) : null,
    warnings: staleWarnings(
      cards.map((card) => card.metric),
      spans,
    ),
    months: monthChoices(scope.today),
    history: history.map(historyRow),
  };
}
