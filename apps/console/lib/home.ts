import {
  display,
  formatCompact,
  formatInr,
  formatInrCompact,
  type Display,
  type Platform,
  type Priority,
} from "@citeladder/core";
import type { AiVisibility, ChannelSummary, HomeData, HomeKpis } from "@citeladder/db";
import type { BadgeTone, Change } from "@citeladder/ui";
import { raiserLabel } from "./actions";
import { CHANNEL_LOOK, formatCount, formatTimes, hasSpendSource, money, type InsightWindow } from "./insights";

export type KpiView = {
  readonly label: string;
  readonly value: Display;
  readonly hint: string;
  readonly change?: Change;
};

export type ChannelRowView = {
  readonly key: string;
  readonly label: string;
  readonly spend: Display;
  readonly reach: Display;
  readonly clicks: Display;
  readonly orders: Display;
  readonly revenue: Display;
  readonly returnOn: Display;
  readonly runsOn: string;
};

export type ActionRowView = {
  readonly id: string;
  readonly title: string;
  readonly priority: { readonly tone: BadgeTone; readonly word: string };
  readonly check: string;
  readonly impact: Display;
};

export type HomeView = {
  readonly kpis: readonly KpiView[];
  readonly review: { readonly open: number; readonly meta: string; readonly top: readonly ActionRowView[] };
  readonly running: readonly {
    readonly key: string;
    readonly channel: string;
    readonly name: string;
    readonly result: Display;
  }[];
  readonly channels: readonly ChannelRowView[];
  readonly segments: readonly { readonly id: string; readonly name: string; readonly size: Display }[];
};

const PRIORITY_LOOK: Readonly<Record<Priority, { readonly tone: BadgeTone; readonly word: string }>> = {
  high: { tone: "negative", word: "High" },
  medium: { tone: "warning", word: "Medium" },
  low: { tone: "neutral", word: "Low" },
};

export const PLATFORM_LABEL: Readonly<Record<Platform, string>> = {
  meta: "Meta ads",
  google: "Google Ads",
  whatsapp: "WhatsApp",
  email: "Email",
  social: "Social",
};

export function revenueChange(now: HomeKpis, before: HomeKpis): Change | undefined {
  return changeBetween({ now: now.matchedRevenuePaise, before: before.matchedRevenuePaise });
}

export function changeBetween({ now, before }: { readonly now: number; readonly before: number }): Change | undefined {
  if (before <= 0) return undefined;
  const percent = Math.round((now / before - 1) * 100);
  if (percent === 0) return { trend: "flat", text: "±0%" };
  return { trend: percent > 0 ? "up" : "down", good: percent > 0, text: `${Math.abs(percent)}%` };
}

function kpis(data: HomeData, window: InsightWindow): KpiView[] {
  const { kpis: now } = data;
  const change = revenueChange(now, data.previous);
  const compared = change === undefined ? "" : ` Change compared with ${window.previousName}.`;
  return [
    {
      label: "Attributed revenue",
      value: { kind: "shown", text: formatInrCompact(now.matchedRevenuePaise) },
      hint: `${formatCount(now.matchedOrders)} orders matched to a campaign by UTM or coupon, ${window.label}.${compared}`,
      ...(change === undefined ? {} : { change }),
    },
    {
      label: "Spend",
      value: display(now.spendPaise, { format: formatInrCompact, whenNull: "not_measured" }),
      hint: `Ads plus message fees, ${window.label}.`,
    },
    {
      label: "Return on spend",
      value: display(now.returnOnSpend, { format: formatTimes, whenNull: "not_measured" }),
      hint: `Attributed revenue ÷ spend, ${window.label}.`,
    },
    {
      label: "New contacts",
      value: { kind: "shown", text: formatCount(now.newContacts) },
      hint: `Opted in to email or WhatsApp, ${window.label}.`,
    },
  ];
}

function reachOrSent(row: ChannelSummary): Display {
  if (row.reach !== null) return { kind: "shown", text: `${formatCompact(row.reach)} reach` };
  return display(row.sent, { format: (sent) => `${formatCount(sent)} sent`, whenNull: "not_measured" });
}

function returnOn(row: ChannelSummary): Display {
  if (!hasSpendSource(row)) return { kind: "absent", reason: "not_applicable" };
  if (row.spendPaise === null || row.spendPaise === 0) return { kind: "absent", reason: "not_measured" };
  return { kind: "shown", text: formatTimes(row.revenuePaise / row.spendPaise) };
}

function visibilityReach(visibility: AiVisibility): Display {
  switch (visibility.kind) {
    case "not_connected":
      return { kind: "absent", reason: "not_connected" };
    case "no_week":
      return { kind: "absent", reason: "not_measured" };
    case "week":
      return { kind: "shown", text: `Named in ${Math.round(visibility.mentionRate * 100)}% of answers` };
    default: {
      const unreachable: never = visibility;
      return unreachable;
    }
  }
}

function aiAnswersRow(visibility: AiVisibility): ChannelRowView {
  const notApplicable: Display = { kind: "absent", reason: "not_applicable" };
  const unmeasured: Display = {
    kind: "absent",
    reason: visibility.kind === "not_connected" ? "not_connected" : "not_measured",
  };
  const reach = visibilityReach(visibility);
  return {
    key: "ai_answers",
    label: "AI answers",
    spend: notApplicable,
    reach,
    clicks: unmeasured,
    orders: unmeasured,
    revenue: unmeasured,
    returnOn: notApplicable,
    runsOn: "CiteLadder",
  };
}

export function channelRows(channels: readonly ChannelSummary[], visibility: AiVisibility): ChannelRowView[] {
  const measured = channels.map((row) => ({
    key: row.channel,
    label: CHANNEL_LOOK[row.channel].label,
    spend: money(row.spendPaise, hasSpendSource(row) ? "not_measured" : "not_applicable"),
    reach: reachOrSent(row),
    clicks: display(row.clicks, { format: formatCount, whenNull: "not_measured" }),
    orders: { kind: "shown", text: formatCount(row.orders) } as const,
    revenue: money(row.revenuePaise, "not_measured"),
    returnOn: returnOn(row),
    runsOn: CHANNEL_LOOK[row.channel].runsOn,
  }));
  return [...measured, aiAnswersRow(visibility)];
}

function reviewMeta(review: HomeData["review"]): string {
  const open = `${formatCount(review.open)} to review`;
  if (review.impactPaise === null) return open;
  const basis = review.estimated === review.open ? "" : ` from ${formatCount(review.estimated)} with an estimate`;
  return `${open}, est. +${formatInr(review.impactPaise)} a month${basis}`;
}

export function reviewView(review: HomeData["review"]): HomeView["review"] {
  return {
    open: review.open,
    meta: reviewMeta(review),
    top: review.top.map((action) => ({
      id: action.id,
      title: action.title,
      priority: PRIORITY_LOOK[action.priority],
      check: raiserLabel(action),
      impact: display(action.impactPaise, { format: (paise) => `+${formatInr(paise)}`, whenNull: "not_measured" }),
    })),
  };
}

export function homeView(data: HomeData, window: InsightWindow): HomeView {
  return {
    kpis: kpis(data, window),
    review: reviewView(data.review),
    running: data.running.map((campaign) => ({
      key: `${campaign.platform}:${campaign.name}`,
      channel: PLATFORM_LABEL[campaign.platform],
      name: campaign.name,
      result: money(campaign.revenuePaise, "not_measured"),
    })),
    channels: channelRows(data.channels, data.aiVisibility),
    segments: data.segments.map((segment) => ({
      id: segment.id,
      name: segment.name,
      size: display(segment.size, { format: formatCount, whenNull: "not_measured" }),
    })),
  };
}
