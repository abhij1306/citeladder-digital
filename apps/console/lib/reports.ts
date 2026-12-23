import {
  addMonths,
  display,
  formatGoal,
  formatInrCell,
  formatInrCompact,
  formatLocalDate,
  GOAL_METRIC_SPECS,
  GOAL_METRICS_BY_MODEL,
  LIMITS,
  monthDays,
  sourceStopped,
  type BusinessModel,
  type Display,
  type GoalMetric,
  type GoalValues,
  type ReportSnapshot,
  type ReportWork,
  type SourceSpans,
} from "@citeladder/core";
import {
  channelSummary,
  finishedWork,
  goalMonth,
  goalTargets,
  leadChannels,
  orderCounts,
  plannedWork,
  sourceSpans,
  type ClientReport,
  type Database,
  type FinishedWork,
  type GoalMonth,
  type InsightQuery,
  type ReportEdit,
} from "@citeladder/db";
import { measuredText } from "./actions";
import { goalCards, monthTitle, type GoalScope, type Verdict } from "./goals";
import { CHANNEL_LOOK, formatCount } from "./insights";

type ChannelFacts = Pick<ReportSnapshot, "channels" | "uncredited">;

const NO_CHANNELS: ChannelFacts = { channels: [], uncredited: { results: null, revenuePaise: null } };

const COUNTED = {
  ecommerce: { counted: "orders", results: "attributed_revenue", cost: "cost_per_order" },
  lead_gen: { counted: "leads", results: "leads", cost: "cost_per_lead" },
} as const satisfies Readonly<
  Record<BusinessModel, { counted: ReportSnapshot["counted"]; results: GoalMetric; cost: GoalMetric }>
>;

type ChannelScope = {
  readonly query: Omit<InsightQuery, "period">;
  readonly month: string;
  readonly model: BusinessModel;
  readonly readings: GoalMonth;
  readonly spendKnown: boolean;
};

async function channelFacts(
  db: Database,
  scope: ChannelScope,
): Promise<ChannelFacts & Pick<ReportSnapshot, "channelsThrough">> {
  const { query, month, model, readings, spendKnown } = scope;
  const metric = COUNTED[model][spendKnown ? "cost" : "results"];
  const to = readings.get(metric)?.coverage.through ?? null;
  if (to === null) return { ...NO_CHANNELS, channelsThrough: null };
  const dated = { ...query, period: { from: monthDays(month).from, to } };
  const facts = await (model === "lead_gen" ? leadSources(db, dated) : orderChannels(db, dated));
  return {
    channelsThrough: to,
    uncredited: facts.uncredited,
    channels: facts.channels
      .map((row) => (spendKnown ? row : { ...row, spendPaise: null }))
      .filter((row) => row.results > 0 || (row.spendPaise !== null && row.spendPaise > 0)),
  };
}

async function orderChannels(db: Database, query: InsightQuery): Promise<ChannelFacts> {
  const [rows, orders] = await Promise.all([channelSummary(db, query), orderCounts(db, query)]);
  return {
    channels: rows.map((row) => ({
      channel: row.channel,
      spendPaise: row.spendPaise,
      results: row.orders,
      revenuePaise: row.revenuePaise,
    })),
    uncredited: {
      results: orders.all - orders.matched,
      revenuePaise: orders.revenuePaise - orders.matchedRevenuePaise,
    },
  };
}

async function leadSources(db: Database, query: InsightQuery): Promise<ChannelFacts> {
  const rows = await leadChannels(db, query);
  return {
    channels: rows.flatMap((row) =>
      row.kind === "channel"
        ? [{ channel: row.source, spendPaise: row.spendPaise, results: row.leads, revenuePaise: row.revenuePaise }]
        : [],
    ),
    uncredited: {
      results: rows.reduce((sum, row) => (row.kind === "unmatched" ? sum + row.leads : sum), 0),
      revenuePaise: null,
    },
  };
}

function workLine(work: FinishedWork): ReportWork {
  const { result } = work;
  const text = result.kind === "written" ? result.text : measuredResult(result.payload);
  return { id: work.id, title: work.title, on: work.on, result: text };
}

function measuredResult(payload: unknown): string {
  return payload === null ? "Still being measured" : measuredText(payload);
}

function wholeMonth(readings: GoalMonth): boolean {
  return [...readings.values()].every(
    ({ coverage }) => !coverage.startsLate && coverage.elapsedDays === coverage.totalDays,
  );
}

function throughDay(readings: GoalMonth): string | null {
  const days = [...readings.values()]
    .flatMap(({ coverage }) => coverage.through ?? [])
    .sort((a, b) => a.localeCompare(b));
  return days.at(-1) ?? null;
}

function gapsOf(metrics: readonly GoalMetric[], spans: SourceSpans, through: string): ReportSnapshot["gaps"] {
  const used = new Set(metrics.flatMap((metric) => GOAL_METRIC_SPECS[metric].sources));
  return [...used].flatMap((source): ReportSnapshot["gaps"] => {
    const span = spans[source];
    if (span === null) return [{ source, newest: null }];
    return sourceStopped(span, spans) && span.last < through ? [{ source, newest: span.last }] : [];
  });
}

export async function takeSnapshot(
  db: Database,
  scope: GoalScope & { readonly month: string },
): Promise<ReportSnapshot> {
  const { month, today } = scope;
  const metrics = GOAL_METRICS_BY_MODEL[scope.businessModel];
  const spans = await sourceSpans(db, scope);
  const read = async (each: string): Promise<GoalMonth> => {
    const all = await goalMonth(db, { ...scope, month: each, spans });
    return new Map([...all].filter(([metric]) => metrics.includes(metric)));
  };
  const [readings, before, targets] = await Promise.all([
    read(month),
    read(addMonths(month, -1)),
    goalTargets(db, { clientId: scope.clientId, from: month, to: month }),
  ]);
  const days = monthDays(month);
  const through = throughDay(readings);
  const whole = wholeMonth(readings);
  const comparable = whole && wholeMonth(before);
  const [facts, finished, planned] = await Promise.all([
    channelFacts(db, {
      query: { clientId: scope.clientId, timeZone: scope.timeZone },
      month,
      model: scope.businessModel,
      readings,
      spendKnown: spans.spend !== null,
    }),
    finishedWork(db, scope),
    plannedWork(db, scope.clientId),
  ]);
  const goals = targets.get(month) ?? {};
  return {
    version: 1,
    takenOn: today,
    through,
    wholeMonth: whole,
    counted: COUNTED[scope.businessModel].counted,
    ...facts,
    results: [...readings].map(([metric, { actual, coverage }]) => ({
      metric,
      actual,
      coverage,
      previous: comparable ? (before.get(metric)?.actual ?? null) : null,
      target: goals[metric] ?? null,
    })),
    gaps: gapsOf(metrics, spans, days.to),
    done: finished.map(workLine),
    next: planned.map((work) => ({ ...work, result: null })),
  };
}

export type ReportFigure = {
  readonly key: GoalMetric;
  readonly label: string;
  readonly value: string | null;
  readonly change: string | null;
  readonly target: string | null;
  readonly verdict: Verdict | null;
  readonly basis: string;
};

export type ReportChannel = {
  readonly key: string;
  readonly label: string;
  readonly spend: Display;
  readonly results: string;
  readonly revenue: Display;
  readonly cost: Display;
  readonly share: number;
};

export type ReportView = {
  readonly title: string;
  readonly covers: string;
  readonly previousName: string;
  readonly figures: readonly ReportFigure[];
  readonly counted: "Orders" | "Leads";
  readonly channels: readonly ReportChannel[];
  readonly notes: readonly string[];
  readonly missing: readonly string[];
  readonly done: readonly ReportWork[];
  readonly next: readonly ReportWork[];
};

const SAME = "about the same";

export function comparedWith({ change, previousName }: { change: string; previousName: string }): string {
  return change === SAME ? `${SAME} as in ${previousName}` : `${change} on ${previousName}`;
}

const PLAIN_BASIS: Readonly<Record<GoalMetric, string>> = {
  store_revenue: "All orders in your online store, without cancelled and fully refunded ones.",
  attributed_revenue: "Orders that came through a campaign link or used a campaign coupon.",
  spend: "Meta and Google ads plus message fees. Our own fees are not included.",
  cost_per_order: "Spend divided by the number of orders that came through marketing.",
  leads: "Every new lead of the month, from all sources.",
  qualified_leads: "Leads of this month that are qualified so far. The number can still rise.",
  customers: "Leads of this month that became customers so far. The number can still rise.",
  cost_per_lead: "Spend divided by the leads that came through marketing.",
  cost_per_qualified_lead: "Spend divided by the qualified leads that came through marketing. It can still fall.",
};

function changeText(actual: number | null, previous: number | null): string | null {
  if (actual === null || previous === null || previous <= 0) return null;
  const percent = Math.round((actual / previous - 1) * 100);
  if (percent === 0) return SAME;
  return `${percent > 0 ? "up" : "down"} ${Math.abs(percent)}%`;
}

function figuresOf(snapshot: ReportSnapshot): ReportFigure[] {
  const targets: GoalValues = Object.fromEntries(
    snapshot.results.flatMap((row) => (row.target === null ? [] : [[row.metric, row.target]])),
  );
  const cards = new Map(
    goalCards(targets, new Map(snapshot.results.map((row) => [row.metric, row]))).map((card) => [card.metric, card]),
  );
  return snapshot.results.map((row) => {
    const card = cards.get(row.metric);
    return {
      key: row.metric,
      label: GOAL_METRIC_SPECS[row.metric].label,
      value: row.actual === null ? null : formatGoal(row.metric, row.actual),
      change: changeText(row.actual, row.previous),
      target: card?.target.replace(/^of /, "") ?? null,
      verdict: card?.verdict ?? null,
      basis: PLAIN_BASIS[row.metric],
    };
  });
}

const MONEY = { format: formatInrCell, whenNull: "not_measured" } as const;

function costOf({ spendPaise, results }: ReportSnapshot["channels"][number]): Display {
  if (spendPaise === null) return display(null, MONEY);
  if (spendPaise === 0 || results === 0) return { kind: "absent", reason: "not_applicable" };
  return display(Math.round(spendPaise / results), MONEY);
}

function channelsOf(snapshot: ReportSnapshot): ReportChannel[] {
  const most = Math.max(1, ...snapshot.channels.map((row) => row.results));
  return [...snapshot.channels]
    .sort((left, right) => right.results - left.results)
    .map((row) => ({
      key: row.channel,
      label: CHANNEL_LOOK[row.channel].label,
      spend: display(row.spendPaise, MONEY),
      results: formatCount(row.results),
      revenue: display(row.revenuePaise, MONEY),
      cost: costOf(row),
      share: row.results / most,
    }));
}

function shorterNote({ channelsThrough, through }: ReportSnapshot): string[] {
  if (channelsThrough === null || channelsThrough === through) return [];
  return [`This part covers days up to ${formatLocalDate(channelsThrough)}, the last day with all the data it needs.`];
}

function uncreditedNote({ counted, uncredited }: ReportSnapshot): string[] {
  const { results, revenuePaise } = uncredited;
  if (results === null || results <= 0) return [];
  if (counted === "leads") {
    return [`${formatCount(results)} more leads came without a campaign link, so no channel is credited with them.`];
  }
  const worth = revenuePaise === null ? "" : `, worth ${formatInrCompact(revenuePaise)},`;
  return [
    `${formatCount(results)} more orders${worth} came without a campaign link or coupon, so no channel is credited with them.`,
  ];
}

const GAP_NAMES = {
  orders: { none: "Shop orders are not connected yet", stopped: "Shop orders" },
  leads: { none: "Leads are not connected yet", stopped: "Leads" },
  spend: { none: "Ad and message spend is not connected yet", stopped: "Ad and message spend" },
} as const;

function missingOf(snapshot: ReportSnapshot): string[] {
  const gaps = snapshot.gaps.map(({ source, newest }) =>
    newest === null
      ? `${GAP_NAMES[source].none}, so figures that need it are left out.`
      : `${GAP_NAMES[source].stopped} arrived only up to ${formatLocalDate(newest)}, so later days are missing.`,
  );
  const empty = snapshot.results
    .filter((row) => row.actual === null)
    .map((row) => `${GOAL_METRIC_SPECS[row.metric].label} could not be measured for this month.`);
  const late = snapshot.results.find((row) => row.coverage.startsLate)?.coverage.from ?? null;
  return [
    ...gaps,
    ...empty,
    ...(late === null ? [] : [`Data for this month starts on ${formatLocalDate(late)}, so earlier days are missing.`]),
  ];
}

export function reportView(month: string, report: Pick<ClientReport, "snapshot" | "hidden">): ReportView {
  const { snapshot } = report;
  const hidden = new Set(report.hidden);
  const shown = (work: ReportWork) => !hidden.has(work.id);
  const through = snapshot.through;
  return {
    title: monthTitle(month),
    covers:
      snapshot.wholeMonth || through === null
        ? monthTitle(month)
        : `${monthTitle(month)}, up to ${formatLocalDate(through)}`,
    previousName: monthTitle(addMonths(month, -1)),
    figures: figuresOf(snapshot),
    counted: snapshot.counted === "orders" ? "Orders" : "Leads",
    channels: channelsOf(snapshot),
    notes: [...uncreditedNote(snapshot), ...shorterNote(snapshot)],
    missing: missingOf(snapshot),
    done: snapshot.done.filter(shown),
    next: snapshot.next.filter(shown),
  };
}

function reachedWord(judged: readonly ReportFigure[], snapshot: ReportSnapshot): string {
  const keys = new Set(judged.map((figure) => figure.key));
  const ended = snapshot.results
    .filter((row) => keys.has(row.metric))
    .map(({ coverage }) => coverage.elapsedDays === coverage.totalDays);
  if (ended.every(Boolean)) return "met";
  return ended.some(Boolean) ? "met or on track" : "on track";
}

function goalSentence(figures: readonly ReportFigure[], snapshot: ReportSnapshot): string[] {
  const judged = figures.filter(({ verdict }) => verdict !== null && verdict.tone !== "neutral");
  if (judged.length === 0) return [];
  const good = judged.filter((figure) => figure.verdict?.tone === "positive").length;
  const words = reachedWord(judged, snapshot);
  if (good === judged.length)
    return [judged.length === 1 ? `The goal was ${words}.` : `All ${good} goals were ${words}.`];
  return [`${good} of ${judged.length} goals were ${words}.`];
}

export function draftSummary(month: string, snapshot: ReportSnapshot): string {
  const view = reportView(month, { snapshot, hidden: [] });
  const [first, ...rest] = view.figures.filter((figure) => figure.value !== null);
  if (first === undefined) return `No results could be measured for ${view.title}.`;
  const lead =
    first.change === null ? "" : `, ${comparedWith({ change: first.change, previousName: view.previousName })}`;
  const [best, second] = view.channels;
  return [
    `In ${view.covers}, ${first.label.toLowerCase()} came to ${first.value}${lead}.`,
    ...rest.map((figure) => `${figure.label} came to ${[figure.value, figure.change ?? []].flat().join(", ")}.`),
    ...(best === undefined || best.results === "0" || best.results === second?.results
      ? []
      : [`${best.label} brought the most ${view.counted.toLowerCase()} (${best.results}).`]),
    ...goalSentence(view.figures, snapshot),
  ].join(" ");
}

export function reportMonths(today: string): string[] {
  const current = today.slice(0, 7);
  return Array.from({ length: LIMITS.goalHistoryMonths + 1 }, (_, index) => addMonths(current, -index));
}

export async function refreshedReport(
  db: Database,
  scope: GoalScope & { readonly month: string },
  report: Pick<ClientReport, "snapshot" | "summary">,
): Promise<Extract<ReportEdit, { kind: "refresh" }>> {
  const snapshot = await takeSnapshot(db, scope);
  const untouched = report.summary === draftSummary(scope.month, report.snapshot);
  const summary = untouched ? draftSummary(scope.month, snapshot) : report.summary;
  return { kind: "refresh", snapshot, summary, seenSummary: report.summary };
}

export function reportFileName({ clientName, month }: { clientName: string; month: string }): string {
  const name = clientName
    .normalize("NFKD")
    .replaceAll(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-|-$/g, "");
  return `${[name, "report", month].filter((part) => part !== "").join("-")}.pdf`;
}
