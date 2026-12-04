import type { ContactRow, SegmentSummary } from "@citeladder/db";

const LABEL_BASE = 10_000;
const LABEL_SPAN = 90_000;
const LABEL_HEX = 8;

export function contactLabel(contactKey: string): string {
  return `Customer ${LABEL_BASE + (Number.parseInt(contactKey.slice(0, LABEL_HEX), 16) % LABEL_SPAN)}`;
}

export function shareOf(part: number, total: number): string | null {
  return total === 0 ? null : `${Math.round((part / total) * 100)}% of contacts`;
}

export function optedIn(row: Pick<ContactRow, "emailOptIn" | "waOptIn">): string {
  const channels = [row.emailOptIn ? "Email" : null, row.waOptIn ? "WhatsApp" : null].filter(
    (channel) => channel !== null,
  );
  return channels.length === 0 ? "None" : channels.join(", ");
}

export function segmentNames(ids: readonly string[], segments: readonly SegmentSummary[]): string[] {
  const names = new Map(segments.map((segment) => [segment.segmentId, segment.name]));
  return ids.map((id) => names.get(id) ?? id);
}

const dayMonth = new Map<string, Intl.DateTimeFormat>();

export function shortDate(instant: Date, timeZone: string): string {
  const formatter =
    dayMonth.get(timeZone) ?? new Intl.DateTimeFormat("en-IN", { timeZone, day: "numeric", month: "short" });
  dayMonth.set(timeZone, formatter);
  return formatter.format(instant);
}
