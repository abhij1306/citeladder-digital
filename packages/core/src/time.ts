import { z } from "zod";
import { LIMITS } from "./limits.ts";

export const DEFAULT_TIMEZONE = "Asia/Kolkata";

const MS_PER_DAY = 86_400_000;
const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

export function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export const timeZoneSchema = z.string().refine(isTimeZone, "unknown IANA time zone");
export const localDateSchema = z.iso.date();
export const monthSchema = z.string().regex(MONTH_PATTERN, "month must be YYYY-MM");

export const periodSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("month"), month: monthSchema }),
  z.object({
    kind: z.literal("days"),
    days: z.number().int().min(1).max(LIMITS.periodDaysMax),
    through: localDateSchema,
  }),
]);
export type Period = z.infer<typeof periodSchema>;

export type PeriodRange = {
  readonly from: string;
  readonly to: string;
  readonly start: Date;
  readonly end: Date;
};

const partsFormatters = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  const cached = partsFormatters.get(timeZone);
  if (cached) return cached;
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  partsFormatters.set(timeZone, formatter);
  return formatter;
}

function wallClock(instant: Date, timeZone: string): Map<string, number> {
  const parts = partsFormatter(timeZone).formatToParts(instant);
  return new Map(parts.filter((part) => part.type !== "literal").map((part) => [part.type, Number(part.value)]));
}

function part(parts: Map<string, number>, type: string): number {
  return parts.get(type) ?? 0;
}

function offsetMs(instant: Date, timeZone: string): number {
  const parts = wallClock(instant, timeZone);
  const asUtc = Date.UTC(
    part(parts, "year"),
    part(parts, "month") - 1,
    part(parts, "day"),
    part(parts, "hour"),
    part(parts, "minute"),
    part(parts, "second"),
  );
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, "0");
}

function utcDateString(epochMs: number): string {
  return new Date(epochMs).toISOString().slice(0, 10);
}

function utcMidnight(date: string): number {
  return Date.parse(`${localDateSchema.parse(date)}T00:00:00.000Z`);
}

export function localDate(instant: Date, timeZone: string): string {
  const parts = wallClock(instant, timeZone);
  return `${pad(part(parts, "year"), 4)}-${pad(part(parts, "month"), 2)}-${pad(part(parts, "day"), 2)}`;
}

export function zonedMidnight(date: string, timeZone: string): Date {
  const guess = utcMidnight(date);
  const first = guess - offsetMs(new Date(guess), timeZone);
  const second = guess - offsetMs(new Date(first), timeZone);
  return firstInstantOf(date, { timeZone, candidate: second });
}

function firstInstantOf(date: string, at: { timeZone: string; candidate: number }): Date {
  const instant = new Date(at.candidate);
  if (localDate(instant, at.timeZone) >= date) return instant;
  return new Date(
    at.candidate + offsetMs(new Date(at.candidate + 2 * MS_PER_DAY), at.timeZone) - offsetMs(instant, at.timeZone),
  );
}

export function zonedInstant(date: string, minutes: number, timeZone: string): Date | null {
  const wall = utcMidnight(date) + minutes * 60_000;
  const guess = wall - offsetMs(new Date(wall), timeZone);
  const instant = new Date(wall - offsetMs(new Date(guess), timeZone));
  return instant.getTime() + offsetMs(instant, timeZone) === wall ? instant : null;
}

export function addDays(date: string, days: number): string {
  return utcDateString(utcMidnight(date) + days * MS_PER_DAY);
}

function monthDates(month: string): { from: string; next: string } {
  const from = `${monthSchema.parse(month)}-01`;
  const start = new Date(utcMidnight(from));
  const next = Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1);
  return { from, next: utcDateString(next) };
}

export function monthDays(month: string): { readonly from: string; readonly to: string; readonly count: number } {
  const { from, next } = monthDates(month);
  const to = addDays(next, -1);
  return { from, to, count: Number(to.slice(8)) };
}

export function addMonths(month: string, months: number): string {
  const start = new Date(utcMidnight(`${monthSchema.parse(month)}-01`));
  return utcDateString(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + months, 1)).slice(0, 7);
}

export function periodRange(period: Period, timeZone: string): PeriodRange {
  switch (period.kind) {
    case "month": {
      const { from, next } = monthDates(period.month);
      return { from, to: addDays(next, -1), start: zonedMidnight(from, timeZone), end: zonedMidnight(next, timeZone) };
    }
    case "days": {
      const from = addDays(period.through, 1 - period.days);
      const next = addDays(period.through, 1);
      return {
        from,
        to: period.through,
        start: zonedMidnight(from, timeZone),
        end: zonedMidnight(next, timeZone),
      };
    }
    default: {
      const unreachable: never = period;
      return unreachable;
    }
  }
}

export function formatLocalDate(date: string): string {
  return new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }).format(
    new Date(utcMidnight(date)),
  );
}

export function formatLocalDateTime(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(instant);
}

export type DateSpan = { readonly from: string; readonly to: string };

export function daysInSpan(span: DateSpan): number {
  return Math.round((Date.parse(span.to) - Date.parse(span.from)) / 86_400_000) + 1;
}
