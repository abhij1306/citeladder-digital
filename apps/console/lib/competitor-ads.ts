import {
  addDays,
  COMPETITOR_AD_ANGLES,
  display,
  formatLocalDate,
  localDate,
  type CompetitorAdAngle,
  type CompetitorAdFormat,
  type CompetitorAdPlatform,
  type CompetitorAdStatus,
  type Display,
} from "@citeladder/core";
import type { CompetitorAdCard, CompetitorAdsBoard, CompetitorBriefAction } from "@citeladder/db";
import { rangeLabel } from "./date-labels";
import { ANGLE_LABELS } from "./competitor-labels";

const DAY_MS = 86_400_000;

export type AdView = {
  readonly id: string;
  readonly competitor: string;
  readonly competitorId: string;
  readonly platform: CompetitorAdPlatform;
  readonly format: CompetitorAdFormat | null;
  readonly status: CompetitorAdStatus;
  readonly days: Display;
  readonly daysRunning: number | null;
  readonly angles: readonly CompetitorAdAngle[];
  readonly offer: string | null;
  readonly hook: string | null;
  readonly copyText: string | null;
  readonly started: Display;
  readonly firstSeen: string;
  readonly lastSeen: Display;
  readonly adUrl: string | null;
  readonly landingUrl: string | null;
  readonly asset: { readonly kind: "image" | "video"; readonly src: string } | null;
  readonly checks: readonly { readonly key: string; readonly when: string; readonly status: CompetitorAdStatus }[];
  readonly longRunner: boolean;
  readonly recheckDue: boolean;
  readonly angleText: string;
};

export type CompetitorBrief = {
  readonly week: string;
  readonly thin: boolean;
  readonly seen: number;
  readonly longRunners: readonly AdView[];
  readonly sharedAngles: readonly { readonly angle: string; readonly competitors: readonly string[] }[];
  readonly newAngles: readonly AdView[];
  readonly testedHard: readonly { readonly competitor: string; readonly concept: string; readonly variants: number }[];
  readonly raised: readonly CompetitorBriefAction[];
};

export type CompetitorAdsView = {
  readonly ads: readonly AdView[];
  readonly brief: CompetitorBrief;
  readonly recheckDue: number;
  readonly competitors: CompetitorAdsBoard["competitors"];
};

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

function threshold(board: CompetitorAdsBoard, name: string): number {
  const value = board.thresholds[name];
  if (value === undefined) throw new Error(`competitor_ads threshold ${name} is missing`);
  return value;
}

function runDays(ad: CompetitorAdCard): number | null {
  return ad.startDate === null || ad.lastSeenActive === null ? null : daysBetween(ad.startDate, ad.lastSeenActive);
}

function concept(ad: CompetitorAdCard): string {
  return ad.tags.offer ?? ad.tags.angles.map((angle) => ANGLE_LABELS[angle]).join(" and ");
}

function combination(ad: CompetitorAdCard): string {
  return `${ad.tags.angles.join("+")}|${ad.tags.offer ?? ""}`;
}

type Scope = { readonly board: CompetitorAdsBoard; readonly week: string; readonly timeZone: string };

function adView(ad: CompetitorAdCard, scope: Scope, clientId: string): AdView {
  const days = runDays(ad);
  const checks = ad.checks.map((check) => ({
    key: check.at.toISOString(),
    when: formatLocalDate(localDate(check.at, scope.timeZone)),
    status: check.status,
  }));
  const lastChecked = ad.checks[0] === undefined ? ad.firstSeen : localDate(ad.checks[0].at, scope.timeZone);
  return {
    id: ad.id,
    competitor: ad.competitor,
    competitorId: ad.competitorId,
    platform: ad.platform,
    format: ad.format,
    status: ad.status,
    daysRunning: days,
    days: display(days, { format: (value) => (value === 1 ? "1 day" : `${value} days`), whenNull: "not_measured" }),
    angles: ad.tags.angles,
    offer: ad.tags.offer,
    hook: ad.tags.hook,
    copyText: ad.copyText,
    started: display(ad.startDate, { format: formatLocalDate, whenNull: "not_set" }),
    firstSeen: formatLocalDate(ad.firstSeen),
    lastSeen: display(ad.lastSeenActive, { format: formatLocalDate, whenNull: "not_measured" }),
    adUrl: ad.adUrl,
    landingUrl: ad.landingUrl,
    asset: ad.asset === null ? null : { kind: ad.asset, src: `/api/c/${clientId}/competitor-ads/${ad.id}/asset` },
    checks,
    longRunner: ad.status === "running" && days !== null && days >= threshold(scope.board, "long_runner_days"),
    recheckDue: ad.status !== "stopped" && lastChecked < scope.week,
    angleText: angleText(ad),
  };
}

function angleText(ad: CompetitorAdCard): string {
  if (!ad.taggingDone) return "Not tagged yet";
  return ad.tags.angles.map((angle) => ANGLE_LABELS[angle]).join(", ") || "No angle found";
}

function isNewAngle(ad: CompetitorAdCard, scope: Scope): boolean {
  const start = ad.startDate;
  if (start === null || start < scope.week || combination(ad) === "|") return false;
  const since = addDays(start, -threshold(scope.board, "new_angle_days"));
  return !scope.board.ads.some(
    (other) =>
      other.id !== ad.id &&
      other.competitorId === ad.competitorId &&
      combination(other) === combination(ad) &&
      other.startDate !== null &&
      other.startDate < start &&
      other.startDate >= since,
  );
}

function testedHard(scope: Scope & { readonly asOf: string }): CompetitorBrief["testedHard"] {
  const window = threshold(scope.board, "tested_window_days");
  const groups = new Map<string, CompetitorAdCard[]>();
  for (const ad of scope.board.ads) {
    const name = concept(ad);
    if (name === "" || ad.startDate === null || ad.startDate >= scope.asOf) continue;
    const key = `${ad.competitorId}|${name}`;
    groups.set(key, [...(groups.get(key) ?? []), ad]);
  }
  return [...groups.values()].flatMap((group) => {
    const latest =
      group
        .map((ad) => ad.startDate ?? "")
        .toSorted((left, right) => left.localeCompare(right))
        .at(-1) ?? "";
    const recent = group.filter((ad) => (ad.startDate ?? "") > addDays(latest, -window));
    const first = group[0];
    return first !== undefined &&
      latest >= addDays(scope.asOf, -window) &&
      recent.length >= threshold(scope.board, "tested_variants")
      ? [{ competitor: first.competitor, concept: concept(first), variants: recent.length }]
      : [];
  });
}

function sharedAngles(longRunners: readonly AdView[], board: CompetitorAdsBoard): CompetitorBrief["sharedAngles"] {
  return COMPETITOR_AD_ANGLES.map((angle) => ({
    angle: ANGLE_LABELS[angle],
    competitors: [
      ...new Set(longRunners.filter((ad) => ad.angles.includes(angle)).map((ad) => ad.competitor)),
    ].toSorted((left, right) => left.localeCompare(right)),
  }))
    .filter((row) => row.competitors.length >= threshold(board, "gap_min_competitors"))
    .toSorted((left, right) => right.competitors.length - left.competitors.length);
}

export function competitorAdsView(
  board: CompetitorAdsBoard,
  scope: { readonly clientId: string; readonly timeZone: string },
): CompetitorAdsView {
  const week = addDays(board.asOf, -threshold(board, "recheck_days"));
  const shared: Scope = { board, week, timeZone: scope.timeZone };
  const ads = board.ads.map((ad) => adView(ad, shared, scope.clientId));
  const byId = new Map(ads.map((ad) => [ad.id, ad]));
  const seen = board.ads.filter(
    (ad) => ad.firstSeen >= week || ad.checks.some((check) => localDate(check.at, scope.timeZone) >= week),
  ).length;
  const longRunners = ads
    .flatMap((ad) => (ad.longRunner && ad.daysRunning !== null ? [{ ad, days: ad.daysRunning }] : []))
    .toSorted((left, right) => right.days - left.days)
    .map((entry) => entry.ad);
  return {
    ads,
    competitors: board.competitors,
    recheckDue: ads.filter((ad) => ad.recheckDue).length,
    brief: {
      week: rangeLabel({ from: week, to: addDays(board.asOf, -1) }),
      thin: seen === 0,
      seen,
      longRunners,
      sharedAngles: sharedAngles(longRunners, board),
      newAngles: board.ads.filter((ad) => isNewAngle(ad, shared)).flatMap((ad) => byId.get(ad.id) ?? []),
      testedHard: testedHard({ ...shared, asOf: board.asOf }),
      raised: board.briefs,
    },
  };
}
