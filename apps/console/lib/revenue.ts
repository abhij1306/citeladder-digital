import { display, formatInrCompact, formatLocalDateTime, type Display } from "@citeladder/core";
import type { ChannelSummary, RevenueTotals, RevenueTruthData } from "@citeladder/db";
import type { BadgeTone } from "@citeladder/ui";
import { CHANNEL_LOOK, formatCount, type InsightWindow } from "./insights";
import type { KpiView } from "./home";

export type OverClaim =
  { readonly kind: "measured"; readonly tone: BadgeTone; readonly text: string } | { readonly kind: "absent" };

export type ClaimRowView = {
  readonly key: string;
  readonly label: string;
  readonly claimed: Display;
  readonly matched: string;
  readonly elsewhere: Display;
  readonly overClaim: OverClaim;
};

export type ClaimBar = { readonly channel: string; readonly claimed: number | null; readonly matched: number };

export type RevenueView = {
  readonly summary: {
    readonly text: string;
    readonly meta: string;
    readonly action?: { readonly label: string; readonly href: string };
  } | null;
  readonly kpis: readonly KpiView[];
  readonly chart: {
    readonly bars: readonly ClaimBar[];
    readonly claimedTotal: Display;
    readonly matchedTotal: string;
    readonly description: string;
    readonly monthName: string;
  };
  readonly unmatched: {
    readonly meta: string;
    readonly rows: readonly {
      readonly key: string;
      readonly label: string;
      readonly orders: string;
      readonly revenue: string;
    }[];
  };
  readonly table: readonly ClaimRowView[];
};

const SOURCE_LABELS = new Map<string, string>([
  ["direct", "Direct and brand search"],
  ["organic", "Organic search"],
  ["referral", "Other referrals"],
  ["ai_assistant", "AI assistants (ChatGPT, Perplexity)"],
  ["email", "Email, no campaign"],
  ["whatsapp", "WhatsApp, no campaign"],
  ["social", "Social, no campaign"],
  ["unattributed", "Not matched yet"],
]);

const PAISE_PER_RUPEE = 100;
const PAID_CHANNELS = new Set(["meta_ads", "google_ads"]);

export function overClaim(row: ChannelSummary): OverClaim {
  if (row.claimedOrders === null) return { kind: "absent" };
  const claimed = Math.round(row.claimedOrders);
  if (row.orders === 0) {
    return claimed === 0
      ? { kind: "measured", tone: "positive", text: "0%" }
      : { kind: "measured", tone: "warning", text: "None matched" };
  }
  const percent = Math.max(0, Math.round(((claimed - row.orders) / row.orders) * 100));
  return percent === 0
    ? { kind: "measured", tone: "positive", text: "0%" }
    : { kind: "measured", tone: "warning", text: `+${percent}%` };
}

function kpis(totals: RevenueTotals, window: InsightWindow): KpiView[] {
  return [
    {
      label: "Shopify revenue",
      value: { kind: "shown", text: formatInrCompact(totals.shopifyRevenuePaise) },
      hint: `${formatCount(totals.shopifyOrders)} orders, ${window.label}. Source of truth.`,
    },
    {
      label: "Matched to a campaign",
      value: { kind: "shown", text: formatInrCompact(totals.matchedRevenuePaise) },
      hint: `${formatCount(totals.matchedOrders)} orders matched by UTM or coupon, ${window.label}.`,
    },
    {
      label: "Claimed by platforms",
      value: display(totals.claimedRevenuePaise, { format: formatInrCompact, whenNull: "not_measured" }),
      hint: `Sum of every channel's own report, ${window.label}.`,
    },
    {
      label: "Over-claimed (estimate)",
      value: display(totals.overClaimedOrders, {
        format: (orders) => `${formatCount(orders)} orders`,
        whenNull: "not_measured",
      }),
      hint: `Orders Meta and Google claim minus Shopify orders that landed from a paid ad, ${window.label}. An estimate, not proof that two platforms claimed the same order.`,
    },
  ];
}

function rupees(paise: number): number {
  return paise / PAISE_PER_RUPEE;
}

function barSentence(row: ChannelSummary): string {
  const label = CHANNEL_LOOK[row.channel].label;
  const matched = formatInrCompact(row.revenuePaise);
  if (row.claimedRevenuePaise === null) return `${label} is not reported by the platform; ${matched} matched.`;
  return `${label} claimed ${formatInrCompact(row.claimedRevenuePaise)}, ${matched} matched.`;
}

function chart(data: RevenueTruthData, monthName: string): RevenueView["chart"] {
  return {
    bars: data.channels.map((row) => ({
      channel: CHANNEL_LOOK[row.channel].label,
      claimed: row.claimedRevenuePaise === null ? null : rupees(row.claimedRevenuePaise),
      matched: rupees(row.revenuePaise),
    })),
    claimedTotal: display(data.totals.claimedRevenuePaise, { format: formatInrCompact, whenNull: "not_measured" }),
    matchedTotal: formatInrCompact(data.totals.matchedRevenuePaise),
    description: data.channels.map(barSentence).join(" "),
    monthName,
  };
}

function unmatched(totals: RevenueTotals): RevenueView["unmatched"] {
  const rows = totals.unmatched.toSorted(
    (left, right) => right.orders - left.orders || left.source.localeCompare(right.source),
  );
  const orders = rows.reduce((sum, row) => sum + row.orders, 0);
  const revenue = rows.reduce((sum, row) => sum + row.revenuePaise, 0);
  return {
    meta: `${formatCount(orders)} orders · ${formatInrCompact(revenue)}`,
    rows: rows.map((row) => ({
      key: row.source,
      label: SOURCE_LABELS.get(row.source) ?? row.source,
      orders: formatCount(row.orders),
      revenue: formatInrCompact(row.revenuePaise),
    })),
  };
}

function summary(
  data: RevenueTruthData,
  scope: { readonly clientId: string; readonly timeZone: string; readonly window: InsightWindow },
): RevenueView["summary"] {
  if (data.summary === null || !scope.window.latest) return null;
  const meta = `Revenue truth check · ${formatLocalDateTime(data.summary.finishedAt, scope.timeZone)}`;
  const [only, ...more] = data.summary.actionIds;
  if (only === undefined) return { text: data.summary.text, meta };
  const action =
    more.length === 0
      ? { label: "Review Action", href: `/c/${scope.clientId}/actions/${only}` }
      : { label: "See Actions", href: `/c/${scope.clientId}/actions` };
  return { text: data.summary.text, meta, action };
}

export function revenueView(
  data: RevenueTruthData,
  scope: { readonly clientId: string; readonly timeZone: string; readonly window: InsightWindow },
): RevenueView {
  return {
    summary: summary(data, scope),
    kpis: kpis(data.totals, scope.window),
    chart: chart(data, scope.window.monthName),
    unmatched: unmatched(data.totals),
    table: data.channels.map((row) => ({
      key: row.channel,
      label: CHANNEL_LOOK[row.channel].label,
      claimed: display(row.claimedOrders, {
        format: (orders) => formatCount(Math.round(orders)),
        whenNull: "not_measured",
      }),
      matched: formatCount(row.orders),
      elsewhere: PAID_CHANNELS.has(row.channel)
        ? display(data.totals.overClaimedOrders, { format: formatCount, whenNull: "not_measured" })
        : { kind: "absent", reason: "not_applicable" },
      overClaim: overClaim(row),
    })),
  };
}
