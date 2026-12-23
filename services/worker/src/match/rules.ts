import {
  CHANNEL_OF_PLATFORM,
  landingSourceOf,
  paidPlatformOf,
  utmKey,
  type Channel,
  type LandingSource,
  type MatchMethod,
  type Platform,
} from "@citeladder/core";

export type MatchCampaign = {
  readonly platform: Platform;
  readonly campaignId: string;
  readonly utmCampaign: string | null;
  readonly couponCode: string | null;
};

export type MatchOrder = {
  readonly discountCodes: readonly string[];
  readonly utmSource: string | null;
  readonly utmMedium: string | null;
  readonly utmCampaign: string | null;
  readonly referrerDomain: string | null;
  readonly financialStatus: string;
  readonly cancelled: boolean;
};

export type Attribution = {
  readonly method: MatchMethod;
  readonly platform: Platform | null;
  readonly channel: Channel | null;
  readonly campaignId: string | null;
  readonly landingSource: LandingSource;
};

export type MatchOutcome =
  { readonly kind: "excluded" } | { readonly kind: "attributed"; readonly attribution: Attribution };

export type CampaignIndex = {
  readonly byCoupon: ReadonlyMap<string, MatchCampaign>;
  readonly byUtm: ReadonlyMap<string, MatchCampaign>;
};

export const EXCLUDED_STATUSES: ReadonlySet<string> = new Set(["refunded", "voided"]);
export function isCountedOrder(order: Pick<MatchOrder, "financialStatus" | "cancelled">): boolean {
  return !order.cancelled && !EXCLUDED_STATUSES.has(order.financialStatus);
}

export function indexCampaigns(campaigns: readonly MatchCampaign[]): CampaignIndex {
  const byCoupon = new Map<string, MatchCampaign>();
  const byUtm = new Map<string, MatchCampaign>();
  for (const campaign of campaigns) {
    const coupon = (campaign.couponCode ?? "").trim().toUpperCase();
    const utm = utmKey(campaign.utmCampaign);
    if (coupon !== "" && !byCoupon.has(coupon)) byCoupon.set(coupon, campaign);
    if (utm !== "" && !byUtm.has(utm)) byUtm.set(utm, campaign);
  }
  return { byCoupon, byUtm };
}

function matched(campaign: MatchCampaign, method: MatchMethod, order: MatchOrder): MatchOutcome {
  return {
    kind: "attributed",
    attribution: {
      method,
      platform: campaign.platform,
      channel: CHANNEL_OF_PLATFORM[campaign.platform],
      campaignId: campaign.campaignId,
      landingSource: landingSourceOf(order),
    },
  };
}

export function matchOrder(order: MatchOrder, index: CampaignIndex): MatchOutcome {
  if (!isCountedOrder(order)) return { kind: "excluded" };
  const byCoupon = order.discountCodes
    .map((code) => index.byCoupon.get(code.trim().toUpperCase()))
    .find((campaign) => campaign !== undefined);
  if (byCoupon !== undefined) return matched(byCoupon, "coupon", order);
  const byUtm = index.byUtm.get(utmKey(order.utmCampaign));
  if (byUtm !== undefined) return matched(byUtm, "utm", order);
  return {
    kind: "attributed",
    attribution: {
      method: "none",
      platform: paidPlatformOf(order),
      channel: null,
      campaignId: null,
      landingSource: landingSourceOf(order),
    },
  };
}
