import {
  ALL_SESSIONS,
  compareRates,
  display,
  formatLocalDate,
  SIGNIFICANCE,
  type ConversionGoal,
  type Display,
  type LandingDevice,
  type RateSample,
} from "@citeladder/core";
import type { ConversionData, LandingPageTotal } from "@citeladder/db";
import { formatCount } from "./insights";

export type StepView = {
  readonly key: string;
  readonly label: string;
  readonly sessions: Display;
  readonly share: number;
  readonly ofVisits: Display;
  readonly ofPrevious: Display;
  readonly mobile: Display;
  readonly desktop: Display;
  readonly biggestLoss: boolean;
};

export type PageRow = {
  readonly page: string;
  readonly sessions: string;
  readonly conversions: Display;
  readonly rate: Display;
  readonly verdict: "below" | "above" | "usual" | "few" | "unmeasured";
};

export type ConversionView = {
  readonly steps: readonly StepView[];
  readonly pages: readonly PageRow[];
  readonly rate: Display;
  readonly mobileRate: Display;
  readonly desktopRate: Display;
  readonly sessions: Display;
  readonly headline: string | null;
  readonly deviceNote: string | null;
  readonly notes: readonly string[];
};

const NOT_MEASURED: Display = { kind: "absent", reason: "not_measured" };
const NOT_APPLICABLE: Display = { kind: "absent", reason: "not_applicable" };

export function formatRate(value: number): string {
  const percent = value * 100;
  return `${percent.toFixed(percent < 10 ? 2 : 1)}%`;
}

function rateOf(part: number | null, whole: number | null): Display {
  if (part === null || whole === null || whole === 0) return NOT_MEASURED;
  return display(part / whole, { format: formatRate, whenNull: "not_measured" });
}

function countDisplay(value: number | null): Display {
  return display(value, { format: formatCount, whenNull: "not_measured" });
}

type Counter = (event: ConversionGoal["steps"][number]["event"], device?: LandingDevice) => number | null;

function counter(data: ConversionData): Counter {
  return (event, device) => {
    if (!data.seen.has(event) || data.coverage === null) return null;
    return data.counts
      .filter((row) => row.event === event && (device === undefined || row.device === device))
      .reduce((sum, row) => sum + row.sessions, 0);
  };
}

type Transition = { readonly from: string; readonly to: string; readonly key: string; readonly kept: number };

function transitions(goal: ConversionGoal, count: Counter): Transition[] {
  return goal.steps.flatMap((step, index) => {
    const before = goal.steps[index - 1];
    if (before === undefined || before.event === ALL_SESSIONS) return [];
    const kept = count(step.event);
    const reached = count(before.event);
    if (kept === null || reached === null || reached === 0 || kept > reached) return [];
    return [{ from: before.label, to: step.label, key: step.event, kept: kept / reached }];
  });
}

function shareOfPrevious(sessions: number | null, before: number | null): Display {
  if (sessions === null || before === null) return NOT_MEASURED;
  return sessions <= before ? rateOf(sessions, before) : NOT_APPLICABLE;
}

function sampleOf(goal: ConversionGoal, count: Counter, device?: LandingDevice): RateSample | null {
  const sessions = count(ALL_SESSIONS, device);
  const conversions = count(goal.event, device);
  return sessions === null || conversions === null ? null : { sessions, conversions };
}

function verdictOf(page: LandingPageTotal, site: RateSample): PageRow["verdict"] {
  const rest = { sessions: site.sessions - page.sessions, conversions: site.conversions - page.conversions };
  const compared = compareRates(rest, page);
  if (compared === null) return "few";
  if (compared.pValue >= SIGNIFICANCE) return "usual";
  return compared.difference < 0 ? "below" : "above";
}

function deviceNote(goal: ConversionGoal, count: Counter): string | null {
  const mobile = sampleOf(goal, count, "mobile");
  const desktop = sampleOf(goal, count, "desktop");
  const compared = mobile === null || desktop === null ? null : compareRates(desktop, mobile);
  if (compared === null) return null;
  const rates = `${formatRate(compared.rate)} of mobile visits against ${formatRate(compared.baseRate)} on desktop`;
  if (compared.pValue >= SIGNIFICANCE) {
    return `${rates} end in ${goal.outcome}. A gap this size can be chance with this many visits.`;
  }
  return compared.difference < 0
    ? `Mobile converts worse than desktop: ${rates} end in ${goal.outcome}. The gap is larger than chance.`
    : `Mobile converts better than desktop: ${rates} end in ${goal.outcome}. The gap is larger than chance.`;
}

function notesOf(data: ConversionData, input: { readonly goal: ConversionGoal; readonly periodDays: number }) {
  const { goal } = input;
  const { coverage } = data;
  const missing = goal.steps.filter((step) => !data.seen.has(step.event));
  const conversions = data.counts.filter((row) => row.event === goal.event).reduce((sum, row) => sum + row.sessions, 0);
  return [
    ...(missing.length === 0
      ? []
      : [
          `GA4 has never sent ${missing.map((step) => step.event).join(", ")} for this client, so those steps are not measured. Turn the events on in the site's analytics tag.`,
        ]),
    ...(coverage !== null && coverage.days < input.periodDays
      ? [
          `GA4 data covers ${coverage.days} of ${input.periodDays} days, ${formatLocalDate(coverage.firstDay)} to ${formatLocalDate(coverage.lastDay)}.`,
        ]
      : []),
    ...(goal.event === "purchase" && data.seen.has("purchase")
      ? [
          `GA4 counted ${formatCount(conversions)} visits with a purchase; Shopify has ${formatCount(data.orders)} counted orders in the same period. Ad blockers and consent choices hide some visits from GA4.`,
        ]
      : []),
  ];
}

export function conversionView(
  data: ConversionData,
  input: { readonly goal: ConversionGoal; readonly periodDays: number },
): ConversionView {
  const { goal } = input;
  const count = counter(data);
  const visits = count(ALL_SESSIONS);
  const worst = transitions(goal, count).toSorted((left, right) => left.kept - right.kept)[0];
  const site = sampleOf(goal, count);
  const steps = goal.steps.map((step, index): StepView => {
    const sessions = count(step.event);
    const previous = goal.steps[index - 1];
    const before = previous === undefined ? null : count(previous.event);
    const perDevice = (device: LandingDevice) =>
      previous === undefined
        ? countDisplay(count(ALL_SESSIONS, device))
        : rateOf(count(step.event, device), count(ALL_SESSIONS, device));
    return {
      key: step.event,
      label: step.label,
      sessions: countDisplay(sessions),
      share: sessions === null || visits === null || visits === 0 ? 0 : Math.min(1, sessions / visits),
      ofVisits: previous === undefined ? NOT_APPLICABLE : rateOf(sessions, visits),
      ofPrevious: previous === undefined ? NOT_APPLICABLE : shareOfPrevious(sessions, before),
      mobile: perDevice("mobile"),
      desktop: perDevice("desktop"),
      biggestLoss: worst?.key === step.event,
    };
  });
  const rateFor = (device?: LandingDevice) => rateOf(count(goal.event, device), count(ALL_SESSIONS, device));
  return {
    steps,
    pages: data.pages.map((page) => ({
      page: page.page,
      sessions: formatCount(page.sessions),
      conversions: countDisplay(site === null ? null : page.conversions),
      rate: site === null ? NOT_MEASURED : rateOf(page.conversions, page.sessions),
      verdict: site === null ? "unmeasured" : verdictOf(page, site),
    })),
    rate: rateFor(),
    mobileRate: rateFor("mobile"),
    desktopRate: rateFor("desktop"),
    sessions: countDisplay(visits),
    headline:
      worst === undefined
        ? null
        : `After "${worst.from.toLowerCase()}", ${formatRate(1 - worst.kept)} of visits do not reach "${worst.to.toLowerCase()}". This is the biggest loss after the first step.`,
    deviceNote: deviceNote(goal, count),
    notes: data.coverage === null ? [] : notesOf(data, input),
  };
}
