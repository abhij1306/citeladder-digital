import type { PeriodRange } from "@citeladder/core";

const dayMonth = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", day: "numeric", month: "short" });
const dayMonthYear = new Intl.DateTimeFormat("en-IN", {
  timeZone: "UTC",
  day: "numeric",
  month: "short",
  year: "numeric",
});

export function utcDay(date: string): Date {
  return new Date(`${date}T00:00:00Z`);
}

export function rangeLabel(range: Readonly<Pick<PeriodRange, "from" | "to">>): string {
  const from = utcDay(range.from);
  const to = utcDay(range.to);
  const sameMonth = from.getUTCMonth() === to.getUTCMonth() && from.getUTCFullYear() === to.getUTCFullYear();
  const end = dayMonthYear.format(to);
  if (range.from === range.to) return end;
  return sameMonth ? `${from.getUTCDate()}–${end}` : `${dayMonth.format(from)} – ${end}`;
}
