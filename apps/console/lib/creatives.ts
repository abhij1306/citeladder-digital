import { addDays, formatInr, type Display } from "@citeladder/core";
import type { CreativeAction, CreativeHealth, CreativesData } from "@citeladder/db";
import type { BadgeTone } from "@citeladder/ui";
import { summaryView, type SummaryView } from "./insights";

export type CreativeStatus = { readonly word: "Fresh" | "Tiring" | "Tired"; readonly tone: BadgeTone };

export type CreativeCard = {
  readonly key: string;
  readonly name: string;
  readonly kind: string;
  readonly status: CreativeStatus | null;
  readonly bars: readonly (number | null)[];
  readonly barsLabel: string;
  readonly ctr: Display;
  readonly spend: string;
  readonly note: { readonly text: string; readonly href: string } | null;
};

export type CreativesView = {
  readonly summary: SummaryView | null;
  readonly meta: string;
  readonly cards: readonly CreativeCard[];
};

const PERCENT = 100;
const HALF = 2;
const shortDay = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });

function rate(value: number): string {
  return `${(value * PERCENT).toFixed(1)}%`;
}

function channelOf(row: CreativeHealth): string {
  if (row.platform === "meta") return "Meta";
  return row.format === "Video" ? "YouTube" : "Google";
}

function unique(values: readonly string[]): string {
  return [...new Set(values)].join(", ");
}

function sumWeeks(lists: readonly (readonly number[])[]): number[] {
  return lists.reduce<number[]>(
    (totals, list) => (totals.length === 0 ? [...list] : totals.map((total, week) => total + Number(list[week]))),
    [],
  );
}

function weeklyRates(rows: readonly CreativeHealth[]): (number | null)[] {
  const impressions = sumWeeks(rows.map((row) => row.weeklyImpressions));
  return sumWeeks(rows.map((row) => row.weeklyClicks)).map((clicks, week) => {
    const seen = Number(impressions[week]);
    return seen === 0 ? null : clicks / seen;
  });
}

export function creativeStatus(rates: readonly (number | null)[], dropPct: number): CreativeStatus | null {
  const first = rates.find((value) => value !== null);
  const last = rates.at(-1);
  if (first === undefined || first === null || first === 0 || last === undefined || last === null) return null;
  const change = ((last - first) / first) * PERCENT;
  if (change <= -dropPct) return { word: "Tired", tone: "negative" };
  if (change <= -dropPct / HALF) return { word: "Tiring", tone: "warning" };
  return { word: "Fresh", tone: "positive" };
}

function note(
  actions: readonly CreativeAction[],
  scope: { readonly clientId: string; readonly refs: ReadonlySet<string> },
) {
  const action = actions.find((candidate) => candidate.creative !== null && scope.refs.has(candidate.creative));
  return action === undefined ? null : { text: action.title, href: `/c/${scope.clientId}/actions/${action.id}` };
}

function spendOf(group: readonly CreativeHealth[]): number {
  return group.reduce((sum, row) => sum + row.spendPaise, 0);
}

function card(group: readonly CreativeHealth[], scope: { readonly data: CreativesData; readonly clientId: string }) {
  const rates = weeklyRates(group);
  const first = rates.find((value) => value !== null);
  const last = rates.at(-1);
  const known = first !== undefined && first !== null && last !== undefined && last !== null;
  return {
    key: group.map((row) => row.ref).join("|"),
    name: group[0]?.name ?? "",
    kind: `${unique(group.map((row) => row.format))} · ${unique(group.map(channelOf))}`,
    status: creativeStatus(rates, scope.data.dropPct),
    bars: rates,
    barsLabel: `Click rate by week: ${rates.map((value) => (value === null ? "no impressions" : rate(value))).join(", ")}.`,
    ctr: known ? { kind: "shown", text: `${rate(first)} → ${rate(last)}` } : { kind: "absent", reason: "not_measured" },
    spend: formatInr(spendOf(group)),
    note: note(scope.data.actions, { clientId: scope.clientId, refs: new Set(group.map((row) => row.ref)) }),
  } satisfies CreativeCard;
}

export function creativesView(
  data: CreativesData,
  scope: { readonly clientId: string; readonly timeZone: string },
): CreativesView {
  const groups = new Map<string, CreativeHealth[]>();
  for (const row of data.rows) {
    const name = row.name.trim().toLowerCase();
    const key = name === "" ? `ref:${row.ref}` : `name:${name}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const lastDay = data.windowEnd === null ? null : addDays(data.windowEnd, -1);
  const through = lastDay === null ? "" : ` to ${shortDay.format(new Date(`${lastDay}T00:00:00Z`))}`;
  return {
    summary: summaryView(data.summary, { ...scope, checkKey: "creative_fatigue" }),
    meta: `Last 7 weeks${through} · ${unique(data.rows.map(channelOf))}`,
    cards: [...groups.values()]
      .toSorted((left, right) => spendOf(right) - spendOf(left))
      .map((group) => card(group, { data, clientId: scope.clientId })),
  };
}
