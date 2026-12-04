import type { MessagingChannel } from "@citeladder/core";

export const MESSAGING_CAMPAIGN_STATES = [
  "draft",
  "scheduled",
  "live",
  "paused",
  "ended",
  "template_pending",
  "template_rejected",
] as const;
export type MessagingCampaignState = (typeof MESSAGING_CAMPAIGN_STATES)[number];

export type MessagingCampaign = {
  readonly kind: "campaign";
  readonly channel: MessagingChannel;
  readonly campaignId: string;
  readonly name: string;
  readonly status: MessagingCampaignState;
  readonly scheduledAt: string | null;
  readonly audience: string | null;
};

export type MessagingDay = {
  readonly kind: "day";
  readonly channel: MessagingChannel;
  readonly campaignRef: string;
  readonly date: string;
  readonly sent: number;
  readonly delivered: number;
  readonly opened: number | null;
  readonly clicked: number;
};

export type SegmentReach = {
  readonly kind: "segment_reach";
  readonly channel: MessagingChannel;
  readonly segmentId: string;
  readonly reachable: number;
};

export type MessagingRecord = MessagingCampaign | MessagingDay | SegmentReach;

export type DayCounts = { sent: number; delivered: number; opened: number; clicked: number };

export function dayTally(): {
  readonly add: (key: { readonly campaignRef: string; readonly date: string }, counts: Partial<DayCounts>) => void;
  readonly days: (channel: MessagingChannel, from: string) => MessagingDay[];
} {
  const tally = new Map<string, { campaignRef: string; date: string; counts: DayCounts }>();
  return {
    add: (key, counts) => {
      const id = `${key.campaignRef}\u0000${key.date}`;
      const entry = tally.get(id) ?? { ...key, counts: { sent: 0, delivered: 0, opened: 0, clicked: 0 } };
      entry.counts.sent += counts.sent ?? 0;
      entry.counts.delivered += counts.delivered ?? 0;
      entry.counts.opened += counts.opened ?? 0;
      entry.counts.clicked += counts.clicked ?? 0;
      tally.set(id, entry);
    },
    days: (channel, from) =>
      [...tally.values()]
        .filter((entry) => entry.date >= from)
        .toSorted((a, b) => a.campaignRef.localeCompare(b.campaignRef) || a.date.localeCompare(b.date))
        .map((entry) => ({ kind: "day", channel, campaignRef: entry.campaignRef, date: entry.date, ...entry.counts })),
  };
}
