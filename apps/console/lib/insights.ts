import {
  addDays,
  CHECK_NAMES,
  display,
  formatLocalDate,
  formatLocalDateTime,
  formatInrCell,
  LIMITS,
  monthSchema,
  periodRange,
  type Channel,
  type CheckKey,
  type Display,
  type PeriodRange,
} from "@citeladder/core";
import type { ChannelSummary, CheckSummary } from "@citeladder/db";
import { z } from "zod";
import { rangeLabel, utcDay } from "./date-labels";

export const CHANNEL_LOOK: Readonly<Record<Channel, { readonly label: string; readonly runsOn: string }>> = {
  meta_ads: { label: "Meta ads", runsOn: "Meta Marketing API" },
  google_ads: { label: "Google Ads", runsOn: "Google Ads API" },
  whatsapp: { label: "WhatsApp", runsOn: "WhatsApp Cloud API" },
  email: { label: "Email", runsOn: "Email engine" },
  social: { label: "Social, organic", runsOn: "Social scheduler" },
};

export const PERIOD_PRESETS = ["yesterday", "7d", "30d", "this_month"] as const;
export type PeriodPreset = (typeof PERIOD_PRESETS)[number];

const presetSchema = z.enum(PERIOD_PRESETS);
export const periodParamSchema = z.union([presetSchema, monthSchema]);
export const periodQuerySchema = z.object({ period: periodParamSchema.optional() });

export type InsightWindow = {
  readonly param: string;
  readonly period: PeriodRange;
  readonly previous: PeriodRange;
  readonly label: string;
  readonly name: string;
  readonly during: string;
  readonly previousName: string;
  readonly comparison: string;
  readonly versus: string;
  readonly latest: boolean;
};

export type WindowScope = { readonly today: string; readonly timeZone: string };

const monthLong = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", month: "long" });
const monthYear = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", month: "short", year: "numeric" });
const monthShort = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", month: "short" });

const PRESET_DAYS: Readonly<Record<Exclude<PeriodPreset, "this_month">, number>> = { yesterday: 1, "7d": 7, "30d": 30 };

const PRESET_WORDS: Readonly<
  Record<PeriodPreset, { readonly name: string; readonly during: string; readonly previousName: string }>
> = {
  yesterday: { name: "Yesterday", during: "yesterday", previousName: "the day before" },
  "7d": { name: "Last 7 days", during: "in the last 7 days", previousName: "the 7 days before" },
  "30d": { name: "Last 30 days", during: "in the last 30 days", previousName: "the 30 days before" },
  this_month: {
    name: "This month to yesterday",
    during: "this month to yesterday",
    previousName: "the same days last month",
  },
};

function previousMonth(month: string): string {
  return addDays(`${month}-01`, -1).slice(0, 7);
}

function monthInsight(month: string, scope: WindowScope): InsightWindow {
  const period = periodRange({ kind: "month", month }, scope.timeZone);
  const previous = periodRange({ kind: "month", month: previousMonth(month) }, scope.timeZone);
  const to = utcDay(period.to);
  const label = rangeLabel(period);
  const name = monthLong.format(to);
  const versus = monthShort.format(utcDay(previous.from));
  return {
    param: month,
    period,
    previous,
    label,
    name,
    during: `in ${name}`,
    previousName: monthLong.format(utcDay(previous.from)),
    comparison: `${label} · vs ${versus}`,
    versus,
    latest: month === previousMonth(scope.today.slice(0, 7)),
  };
}

function presetRanges(preset: PeriodPreset, scope: WindowScope): Pick<InsightWindow, "period" | "previous"> {
  const yesterday = addDays(scope.today, -1);
  if (preset === "this_month") {
    const days = Number(yesterday.slice(8, 10));
    const monthEnd = addDays(`${yesterday.slice(0, 7)}-01`, -1);
    const sameDay = addDays(`${monthEnd.slice(0, 7)}-01`, days - 1);
    const through = sameDay < monthEnd ? sameDay : monthEnd;
    return {
      period: periodRange({ kind: "days", days, through: yesterday }, scope.timeZone),
      previous: periodRange({ kind: "days", days: Number(through.slice(8, 10)), through }, scope.timeZone),
    };
  }
  const days = PRESET_DAYS[preset];
  return {
    period: periodRange({ kind: "days", days, through: yesterday }, scope.timeZone),
    previous: periodRange({ kind: "days", days, through: addDays(yesterday, -days) }, scope.timeZone),
  };
}

function presetInsight(preset: PeriodPreset, scope: WindowScope): InsightWindow {
  const ranges = presetRanges(preset, scope);
  const label = rangeLabel(ranges.period);
  const versus = rangeLabel(ranges.previous);
  return {
    param: preset,
    ...ranges,
    ...PRESET_WORDS[preset],
    label,
    comparison: `${label} · vs ${versus}`,
    versus,
    latest: true,
  };
}

function presetAvailable(preset: PeriodPreset, today: string): boolean {
  return preset !== "this_month" || !today.endsWith("-01");
}

export function insightWindow(requested: string | undefined, scope: WindowScope): InsightWindow {
  const preset = presetSchema.safeParse(requested);
  if (preset.success && presetAvailable(preset.data, scope.today)) return presetInsight(preset.data, scope);
  const month = monthSchema.safeParse(requested);
  const thisMonth = scope.today.slice(0, 7);
  return monthInsight(month.success && month.data < thisMonth ? month.data : previousMonth(thisMonth), scope);
}

export type PeriodOption = { readonly param: string; readonly label: string };
export type PeriodOptions = { readonly presets: readonly PeriodOption[]; readonly months: readonly PeriodOption[] };

export function periodOptions(today: string): PeriodOptions {
  const months = Array.from({ length: LIMITS.periodMonthOptions }).reduce<string[]>(
    (list) => [...list, previousMonth(list.at(-1) ?? today.slice(0, 7))],
    [],
  );
  return {
    presets: PERIOD_PRESETS.filter((preset) => presetAvailable(preset, today)).map((preset) => ({
      param: preset,
      label: PRESET_WORDS[preset].name,
    })),
    months: months.map((month) => ({ param: month, label: monthYear.format(utcDay(`${month}-01`)) })),
  };
}

export function comparedPeriod(window: InsightWindow, adsThrough: string | null): string {
  return `${window.label}${adDataNote(adsThrough, window)} · vs ${window.versus}`;
}

export function adDataNote(through: string | null, window: InsightWindow): string {
  return through !== null && through < window.period.to ? ` · Ad data up to ${formatLocalDate(through)}` : "";
}

const counts = new Intl.NumberFormat("en-IN");

export function formatCount(value: number): string {
  return counts.format(value);
}

export function formatTimes(value: number): string {
  return `${value.toFixed(1)}×`;
}

export function money(paise: number | null, whenNull: "not_measured" | "not_applicable"): Display {
  return display(paise, { format: formatInrCell, whenNull });
}

export function hasSpendSource(row: ChannelSummary): boolean {
  return row.channel !== "email" && row.channel !== "social";
}

export type SummaryView = {
  readonly text: string;
  readonly meta: string;
  readonly action?: { readonly label: string; readonly href: string };
};

export function summaryView(
  summary: CheckSummary | null,
  scope: { readonly clientId: string; readonly timeZone: string; readonly checkKey: CheckKey },
): SummaryView | null {
  if (summary === null) return null;
  const meta = `${CHECK_NAMES[scope.checkKey]} check · ${formatLocalDateTime(summary.finishedAt, scope.timeZone)}`;
  const [only, ...more] = summary.actionIds;
  if (only === undefined) return { text: summary.text, meta };
  const action =
    more.length === 0
      ? { label: "Review Action", href: `/c/${scope.clientId}/actions/${only}` }
      : { label: "See Actions", href: `/c/${scope.clientId}/actions` };
  return { text: summary.text, meta, action };
}
