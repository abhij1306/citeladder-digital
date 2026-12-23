import { z } from "zod";

export const adsId = z.union([z.string().regex(/^\d{1,30}$/), z.number().int().nonnegative().safe()]).transform(String);
const state = z.enum(["ENABLED", "PAUSED", "ARCHIVED"]);
const amount = z.number().nonnegative().finite();
const count = z.number().int().nonnegative().safe();
const nextToken = z.string().min(1).nullish();

export const profilesSchema = z.array(
  z.object({ profileId: adsId, countryCode: z.string(), currencyCode: z.string() }),
);

export const campaignSchema = z.object({
  campaignId: adsId,
  name: z.string(),
  state,
  budget: z.object({ budget: amount, budgetType: z.string() }),
});

export const keywordSchema = z.object({
  keywordId: adsId,
  campaignId: adsId,
  keywordText: z.string(),
  matchType: z.string(),
  state,
  bid: amount.optional(),
});

export const targetSchema = z.object({
  targetId: adsId,
  campaignId: adsId,
  state,
  bid: amount.optional(),
});

export const negativeKeywordSchema = z.object({
  campaignNegativeKeywordId: adsId,
  campaignId: adsId,
  keywordText: z.string(),
  matchType: z.string(),
  state,
});

export const campaignsPageSchema = z.object({ campaigns: z.array(campaignSchema), nextToken });
export const keywordsPageSchema = z.object({ keywords: z.array(keywordSchema), nextToken });
export const targetsPageSchema = z.object({ targetingClauses: z.array(targetSchema), nextToken });
export const negativesPageSchema = z.object({ campaignNegativeKeywords: z.array(negativeKeywordSchema), nextToken });

export const multiStatusSchema = z.record(
  z.string(),
  z.object({
    success: z.array(z.object({ index: z.number().int() })).default([]),
    error: z
      .array(z.object({ index: z.number().int(), errors: z.array(z.object({ errorType: z.string() }).loose()) }))
      .default([]),
  }),
);

const bidStepSchema = z.object({ id: adsId, from_paise: count, to_paise: count });
export const bidPlanSchema = z.object({
  campaign_id: adsId,
  keywords: z.array(bidStepSchema),
  targets: z.array(bidStepSchema),
});
export type BidStep = Readonly<z.infer<typeof bidStepSchema>>;
export type BidPlan = Readonly<z.infer<typeof bidPlanSchema>>;

export const reportCreatedSchema = z.object({ reportId: z.string().min(1), status: z.string() });

export const reportStatusSchema = z.object({
  reportId: z.string().min(1),
  status: z.enum(["PENDING", "PROCESSING", "COMPLETED", "FAILED"]),
  url: z.url().nullish(),
  failureReason: z.string().nullish(),
});

const metrics = {
  date: z.iso.date(),
  campaignId: adsId,
  cost: amount,
  impressions: count,
  clicks: count,
  purchases7d: count,
  sales7d: amount,
};

export const REPORT_ROWS = {
  campaign: z.object({ ...metrics, campaignName: z.string(), campaignBudgetAmount: amount }),
  keyword: z.object({ ...metrics, keywordId: adsId, keyword: z.string(), matchType: z.string() }),
  target: z.object({ ...metrics, keywordId: adsId, targeting: z.string() }),
  searchTerm: z.object({ ...metrics, keywordId: adsId, searchTerm: z.string() }),
  product: z.object({ ...metrics, adId: adsId, advertisedAsin: z.string(), advertisedSku: z.string() }),
} as const;

export type ReportKind = keyof typeof REPORT_ROWS;
