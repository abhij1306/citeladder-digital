import {
  addDays,
  display,
  formatInrCell,
  monthSchema,
  periodRange,
  type Channel,
  type Display,
  type PeriodRange,
} from "@citeladder/core";
import type { ChannelSummary } from "@citeladder/db";
import { z } from "zod";

export const CHANNEL_LOOK: Readonly<Record<Channel, { readonly label: string; readonly runsOn: string }>> = {
  meta_ads: { label: "Meta ads", runsOn: "Meta Marketing API" },
  google_ads: { label: "Google Ads", runsOn: "Google Ads API" },
  whatsapp: { label: "WhatsApp", runsOn: "WhatsApp Cloud API" },
  email: { label: "Email", runsOn: "Email engine" },
  social: { label: "Social, organic", runsOn: "Social scheduler" },
};

export const periodQuerySchema = z.object({ period: monthSchema.optional() });

export type InsightWindow = {
  readonly period: PeriodRange;
  readonly previous: PeriodRange;
  readonly label: string;
  readonly monthName: string;
  readonly previousName: string;
  readonly comparison: string;
  readonly latest: boolean;
};

const monthLong = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", month: "long" });
const monthYear = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", month: "short", year: "numeric" });
const monthShort = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", month: "short" });

function previousMonth(month: string): string {
  return addDays(`${month}-01`, -1).slice(0, 7);
}

function utcDay(date: string): Date {
  return new Date(`${date}T00:00:00Z`);
}

export function insightWindow(
  requested: string | undefined,
  scope: { readonly today: string; readonly timeZone: string },
): InsightWindow {
  const parsed = monthSchema.safeParse(requested);
  const latest = previousMonth(scope.today.slice(0, 7));
  const month = parsed.success && parsed.data < scope.today.slice(0, 7) ? parsed.data : latest;
  const period = periodRange({ kind: "month", month }, scope.timeZone);
  const previous = periodRange({ kind: "month", month: previousMonth(month) }, scope.timeZone);
  const to = utcDay(period.to);
  const label = `1–${to.getUTCDate()} ${monthYear.format(to)}`;
  return {
    period,
    previous,
    label,
    monthName: monthLong.format(to),
    previousName: monthLong.format(utcDay(previous.from)),
    comparison: `${label} · vs ${monthShort.format(utcDay(previous.from))}`,
    latest: month === latest,
  };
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
