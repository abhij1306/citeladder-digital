import { formatLocalDate, localDate, type FindingArea, type FindingSeverity } from "@citeladder/core";
import type { FindingCounts, PageAuditRow, PageFindingRow } from "@citeladder/db";
import type { BadgeTone } from "@citeladder/ui";
import { formatCount } from "./insights";

export const AREA_LABELS: Readonly<Record<FindingArea, string>> = {
  message: "Message",
  trust: "Trust",
  speed: "Speed",
  mobile: "Phone layout",
  forms: "Forms",
};

export const SEVERITY_LOOK: Readonly<Record<FindingSeverity, { readonly tone: BadgeTone; readonly text: string }>> = {
  high: { tone: "negative", text: "Fix first" },
  medium: { tone: "warning", text: "Worth fixing" },
  low: { tone: "neutral", text: "Small" },
};

export type AuditLook = { readonly tone: BadgeTone; readonly text: string };

export function partlyRead(report: PageAuditRow["report"]): boolean {
  return report?.notChecked.some((entry) => entry.area !== "forms") ?? false;
}

export function auditLook(audit: Pick<PageAuditRow, "status" | "report">, counts: FindingCounts): AuditLook {
  if (audit.status === "running") return { tone: "info", text: "Checking" };
  if (audit.status === "failed") return { tone: "warning", text: "Not checked" };
  if (counts.high > 0) return { tone: "negative", text: `${counts.high} to fix first` };
  if (partlyRead(audit.report)) return { tone: "warning", text: "Partly checked" };
  const clean = counts.medium + counts.low === 0;
  return clean ? { tone: "positive", text: "No problems found" } : { tone: "neutral", text: "Nothing urgent" };
}

export function pagePath(url: string): string {
  const { pathname, search } = new URL(url);
  return `${pathname}${search}`;
}

export function checkedOn(at: Date, timeZone: string): string {
  return formatLocalDate(localDate(at, timeZone));
}

export type FindingGroup = { readonly area: FindingArea; readonly findings: readonly PageFindingRow[] };

export function byArea(findings: readonly PageFindingRow[]): readonly FindingGroup[] {
  const groups = new Map<FindingArea, PageFindingRow[]>();
  for (const finding of findings) groups.set(finding.area, [...(groups.get(finding.area) ?? []), finding]);
  return [...groups].map(([area, inArea]) => ({ area, findings: inArea }));
}

export function measuredLines(report: NonNullable<PageAuditRow["report"]>): readonly string[] {
  return [
    `Our server waited ${formatCount(report.responseMs)} ms for the first byte, in one try.`,
    `The page code is ${formatCount(Math.round(report.htmlBytes / 1_000))} KB before images and scripts.`,
  ];
}
