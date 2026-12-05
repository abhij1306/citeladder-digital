import { z } from "zod";
import type { DemoMarketplaceData } from "../../fixtures/marketplaces.ts";

const id = z.string().regex(/^\d{1,30}$/);
const paise = z.number().int().nonnegative();
const state = z.enum(["ENABLED", "PAUSED", "ARCHIVED"]);
const reportRow = z.looseObject({ date: z.iso.date() });

export const REPORT_TYPES = ["spCampaigns", "spTargeting", "spSearchTerm", "spAdvertisedProduct"] as const;

export const amazonAdsSchema = z.object({
  profileId: id,
  campaigns: z.array(z.object({ campaignId: id, name: z.string(), state, dailyBudgetPaise: paise })),
  keywords: z.array(
    z.object({
      keywordId: id,
      campaignId: id,
      adGroupId: id,
      keywordText: z.string(),
      matchType: z.enum(["EXACT", "PHRASE", "BROAD"]),
      state,
      bidPaise: paise,
    }),
  ),
  targets: z.array(
    z.object({ targetId: id, campaignId: id, adGroupId: id, expression: z.string(), state, bidPaise: paise }),
  ),
  negatives: z.array(
    z.object({
      campaignNegativeKeywordId: id,
      campaignId: id,
      keywordText: z.string(),
      matchType: z.enum(["NEGATIVE_EXACT", "NEGATIVE_PHRASE"]),
      state,
    }),
  ),
  reports: z.object({
    campaign: z.array(reportRow),
    keyword: z.array(reportRow),
    target: z.array(reportRow),
    searchTerm: z.array(reportRow),
    product: z.array(reportRow),
  }),
});

export type AmazonAdsData = z.infer<typeof amazonAdsSchema>;

export const DEMO_ADS_PROFILE_ID = "3300000000000001";
const AUTO_CAMPAIGN = "310000000002";
const KEYWORD_BID_PAISE = 1_400;
const TARGET_BID_PAISE = 1_000;

export function emptyAmazonAds(): AmazonAdsData {
  return {
    profileId: DEMO_ADS_PROFILE_ID,
    campaigns: [],
    keywords: [],
    targets: [],
    negatives: [],
    reports: { campaign: [], keyword: [], target: [], searchTerm: [], product: [] },
  };
}

function metrics(day: {
  readonly date: string;
  readonly campaignId: string;
  readonly spendPaise: number;
  readonly impressions: number;
  readonly clicks: number;
  readonly platformOrders: number;
  readonly platformRevenuePaise: number;
}) {
  return {
    date: day.date,
    campaignId: Number(day.campaignId),
    cost: day.spendPaise / 100,
    impressions: day.impressions,
    clicks: day.clicks,
    purchases7d: day.platformOrders,
    sales7d: day.platformRevenuePaise / 100,
  };
}

export function amazonAdsFromDemo(demo: DemoMarketplaceData): AmazonAdsData {
  const campaigns = demo.campaigns.filter((row) => row.platform === "amazon_ads");
  const adDays = demo.adDays.filter((row) => row.platform === "amazon_ads");
  const terms = demo.searchTerms.filter((row) => row.platform === "amazon_ads");
  const asinOf = new Map(demo.listings.filter((row) => row.channel === "amazon").map((row) => [row.productId, row]));
  const manual = campaigns.filter((row) => row.campaignId !== AUTO_CAMPAIGN);
  const keywordTexts = [...new Set(terms.map((row) => `${row.campaignId}|${row.searchTerm}`))];
  const keywords = keywordTexts.flatMap((key, index) => {
    const [campaignId = "", keywordText = ""] = key.split("|");
    if (!manual.some((row) => row.campaignId === campaignId)) return [];
    return [
      {
        keywordId: String(340_000_000_001 + index),
        campaignId,
        adGroupId: campaignId.replace(/^31/, "35"),
        keywordText,
        matchType: "BROAD" as const,
        state: "ENABLED" as const,
        bidPaise: KEYWORD_BID_PAISE,
      },
    ];
  });
  const keywordOf = (campaignId: string, text: string) =>
    keywords.find((row) => row.campaignId === campaignId && row.keywordText === text)?.keywordId ?? "0";
  return {
    ...emptyAmazonAds(),
    campaigns: campaigns.map((row) => ({
      campaignId: row.campaignId,
      name: row.name,
      state: "ENABLED" as const,
      dailyBudgetPaise: row.dailyBudgetPaise,
    })),
    keywords,
    targets: [
      {
        targetId: "360000000001",
        campaignId: AUTO_CAMPAIGN,
        adGroupId: "350000000002",
        expression: "close-match",
        state: "ENABLED",
        bidPaise: TARGET_BID_PAISE,
      },
    ],
    reports: {
      campaign: adDays.map((day) => {
        const campaign = campaigns.find((row) => row.campaignId === day.campaignId);
        return {
          ...metrics(day),
          campaignName: campaign?.name ?? "",
          campaignBudgetAmount: (campaign?.dailyBudgetPaise ?? 0) / 100,
        };
      }),
      keyword: terms
        .filter((day) => day.campaignId !== AUTO_CAMPAIGN)
        .map((day) => ({
          ...metrics(day),
          keywordId: Number(keywordOf(day.campaignId, day.searchTerm)),
          keyword: day.searchTerm,
          matchType: "BROAD",
        })),
      target: adDays
        .filter((day) => day.campaignId === AUTO_CAMPAIGN)
        .map((day) => ({ ...metrics(day), keywordId: 360_000_000_001, targeting: "close-match" })),
      searchTerm: terms.map((day) => ({
        ...metrics(day),
        keywordId: Number(keywordOf(day.campaignId, day.searchTerm)),
        searchTerm: day.searchTerm,
      })),
      product: adDays.map((day) => {
        const asin = asinOf.get(day.productId)?.channelProductId ?? "B000000000";
        return { ...metrics(day), adId: Number(day.adId), advertisedAsin: asin, advertisedSku: `DHT-${asin}` };
      }),
    },
  };
}
