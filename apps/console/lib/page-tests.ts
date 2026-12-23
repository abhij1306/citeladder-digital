import {
  controlSpan,
  display,
  formatLocalDate,
  readPageTest,
  type DateSpan,
  type Display,
  type PageTestCaution,
  type PageTestDecision,
  type PageTestDesign,
  type PageTestReading,
  type PageTestState,
  type TestSide,
} from "@citeladder/core";
import { planOf, type PageTestRecord } from "@citeladder/db";
import type { BadgeTone } from "@citeladder/ui";
import { formatRate } from "./conversion";
import { formatCount } from "./insights";
import { DECISION_LABELS, DESIGN_LABELS, GOAL_LABELS } from "./page-test-labels";

export const TEST_LOOK: Readonly<Record<PageTestState, { readonly tone: BadgeTone; readonly text: string }>> = {
  planned: { tone: "neutral", text: "Planned" },
  running: { tone: "info", text: "Running" },
  waiting: { tone: "info", text: "Waiting for results" },
  cancelled: { tone: "neutral", text: "Cancelled" },
  not_measured: { tone: "warning", text: "Not measured" },
  too_small: { tone: "warning", text: "Not enough data" },
  no_difference: { tone: "neutral", text: "No clear difference" },
  better: { tone: "positive", text: "Better" },
  worse: { tone: "negative", text: "Worse" },
};

const NOT_MEASURED: Display = { kind: "absent", reason: "not_measured" };

export type SideView = {
  readonly key: "control" | "variant";
  readonly label: string;
  readonly page: string;
  readonly dates: string;
  readonly sessions: Display;
  readonly conversions: Display;
  readonly rate: Display;
};

export type PageTestView = {
  readonly id: string;
  readonly hypothesis: string;
  readonly change: string;
  readonly page: string;
  readonly design: string;
  readonly goal: string;
  readonly dates: string;
  readonly state: PageTestState;
  readonly finding: string;
  readonly details: readonly string[];
  readonly cautions: readonly string[];
  readonly sides: readonly SideView[];
  readonly decision: { readonly label: string; readonly note: string | null } | null;
  readonly decided: Display;
  readonly can: { readonly cancel: boolean; readonly decide: boolean; readonly enterResults: boolean };
};

export function spanLabel(span: DateSpan): string {
  return `${formatLocalDate(span.from)} to ${formatLocalDate(span.to)}`;
}

function points(value: number): string {
  return `${value >= 0 ? "+" : "−"}${Math.abs(value * 100).toFixed(2)}`;
}

function comparisonText(reading: PageTestReading): string | null {
  const { comparison } = reading;
  if (comparison === null) return null;
  return `The rate went from ${formatRate(comparison.baseRate)} to ${formatRate(comparison.rate)}. The true change is likely between ${points(comparison.low)} and ${points(comparison.high)} points (95% range).`;
}

function noDifferenceText(small: boolean, liftPercent: number): string {
  return small
    ? `The difference is within what chance alone would cause, and the test was too small to rule out the ${liftPercent}% change you were looking for.`
    : `The difference is within what chance alone would cause. An effect smaller than the ${liftPercent}% you were looking for can still be real.`;
}

function findingText(reading: PageTestReading, liftPercent: number): string {
  const { state } = reading;
  switch (state) {
    case "planned":
      return "This test has not started.";
    case "running":
      return "The test is still running. The result is read once, after the last day, because an early lead often disappears.";
    case "waiting":
      return "The test has ended and its results have not arrived yet.";
    case "cancelled":
      return "This test was cancelled before its last day, so it has no result.";
    case "not_measured":
      return "GA4 has no data for this goal or these days, so the test cannot be read.";
    case "too_small":
      return "Too few visits converted to say anything. This is not a sign that the change failed.";
    case "no_difference":
      return noDifferenceText(reading.cautions.includes("under_planned"), liftPercent);
    case "better":
      return "The changed page converted better, by more than chance would explain.";
    case "worse":
      return "The changed page converted worse, by more than chance would explain.";
    default: {
      const unreachable: never = state;
      return unreachable;
    }
  }
}

const CAUTIONS: Readonly<Record<PageTestCaution, string>> = {
  other_changes:
    "Before and after are different weeks. A sale, a season, new ads or a stock change in the same days could cause this result too.",
  not_random:
    "Visitors were not split at random between the two pages. Different ads or links may have sent different people to each.",
  uneven_split:
    "The two sides got clearly different numbers of visits. If the tool was set to an even split, something went wrong with it.",
  partial_weeks: "The test did not run for whole weeks, so weekdays and weekends are not balanced.",
  missing_days: "GA4 has no data for some of the days.",
  under_planned:
    "The test got fewer visits than it needed. Results from small tests tend to look bigger than they really are.",
};

function sideView(input: {
  readonly key: "control" | "variant";
  readonly label: string;
  readonly page: string;
  readonly span: DateSpan;
  readonly side: TestSide | null;
  readonly goalSeen: boolean;
}): SideView {
  const { side } = input;
  const measured = side !== null && (side.days > 0 || side.sample.sessions > 0);
  const sessions = measured ? side.sample.sessions : null;
  const conversions = measured && input.goalSeen ? side.sample.conversions : null;
  const rate = sessions === null || sessions === 0 || conversions === null ? null : conversions / sessions;
  return {
    key: input.key,
    label: input.label,
    page: input.page,
    dates: spanLabel(input.span),
    sessions: display(sessions, { format: formatCount, whenNull: "not_measured" }),
    conversions: display(conversions, { format: formatCount, whenNull: "not_measured" }),
    rate: rate === null ? NOT_MEASURED : { kind: "shown", text: formatRate(rate) },
  };
}

const SIDE_LABELS: Readonly<Record<PageTestDesign, readonly [string, string]>> = {
  before_after: ["Before", "After"],
  two_pages: ["Current page", "New page"],
  entered: ["Original", "Changed"],
};

function neededText(record: PageTestRecord, needed: number | null): string | null {
  if (needed === null) return null;
  return `To see a ${record.test.liftPercent}% change from the current rate, each side needs about ${formatCount(needed)} visits.`;
}

function decidedDisplay(decision: PageTestDecision | null, due: boolean): Display {
  if (decision !== null) return { kind: "shown", text: DECISION_LABELS[decision] };
  return due ? { kind: "shown", text: "Not decided" } : { kind: "absent", reason: "not_applicable" };
}

const FINAL: ReadonlySet<PageTestState> = new Set(["not_measured", "too_small", "no_difference", "better", "worse"]);

export function pageTestView(record: PageTestRecord): PageTestView {
  const { test, evidence } = record;
  const reading = readPageTest(planOf(test), evidence);
  const [controlLabel, variantLabel] = SIDE_LABELS[test.design];
  const { goalSeen } = evidence;
  const running = { from: test.startsOn, to: test.endsOn };
  const open = test.cancelledAt === null;
  return {
    id: test.id,
    hypothesis: test.hypothesis,
    change: test.change,
    page: test.page,
    design: test.resultSource === null ? DESIGN_LABELS[test.design] : `Split test in ${test.resultSource}`,
    goal: GOAL_LABELS[test.goal],
    dates: spanLabel(running),
    state: reading.state,
    finding: findingText(reading, test.liftPercent),
    details: [comparisonText(reading), neededText(record, reading.neededPerSide)].filter((line) => line !== null),
    cautions: reading.cautions.map((caution) => CAUTIONS[caution]),
    sides: [
      sideView({
        key: "control",
        label: controlLabel,
        page: test.page,
        span: controlSpan(test),
        side: evidence.control,
        goalSeen,
      }),
      sideView({
        key: "variant",
        label: variantLabel,
        page: test.variantPage ?? test.page,
        span: running,
        side: evidence.variant,
        goalSeen,
      }),
    ],
    decision: test.decision === null ? null : { label: DECISION_LABELS[test.decision], note: test.decisionNote },
    decided: decidedDisplay(test.decision, FINAL.has(reading.state)),
    can: {
      cancel: open && evidence.today <= test.endsOn,
      decide: FINAL.has(reading.state),
      enterResults: open && test.design === "entered" && test.decision === null && evidence.today > test.endsOn,
    },
  };
}
