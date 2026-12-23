import { readFileSync } from "node:fs";
import { z } from "zod";
import { amazonAdsSchema } from "./amazon-ads-data.ts";
import { amazonSpSchema } from "./amazon-sp-data.ts";

const numericId = z.string().regex(/^\d{1,20}$/);
const day = z.iso.date();
const instant = z.iso.datetime({ offset: true });
const paise = z.number().int().nonnegative();
const count = z.number().int().nonnegative();
const share = z.number().min(0).max(1);

const consentState = z.enum(["subscribed", "not_subscribed", "unsubscribed", "pending"]);

const shopifySchema = z.object({
  locationId: numericId,
  products: z.array(
    z.object({
      id: numericId,
      title: z.string().min(1),
      handle: z.string().min(1),
      productType: z.string(),
      status: z.enum(["active", "draft", "archived"]),
      createdAt: instant,
      imageUrl: z.url(),
      variants: z
        .array(
          z.object({
            id: numericId,
            title: z.string().min(1),
            sku: z.string(),
            pricePaise: paise,
            compareAtPricePaise: paise.nullable(),
            inventoryItemId: numericId,
            available: z.number().int(),
          }),
        )
        .min(1),
    }),
  ),
  customers: z.array(
    z.object({
      id: numericId,
      firstName: z.string(),
      lastName: z.string(),
      email: z.email().nullable(),
      phone: z.string().nullable(),
      city: z.string().nullable(),
      createdAt: instant,
      emailConsent: consentState,
      smsConsent: consentState,
      consentUpdatedAt: instant.nullable(),
    }),
  ),
  orders: z.array(
    z.object({
      id: numericId,
      number: z.number().int().positive(),
      createdAt: instant,
      cancelledAt: instant.nullable(),
      closedAt: instant.nullable(),
      financialStatus: z.enum([
        "pending",
        "authorized",
        "paid",
        "partially_paid",
        "partially_refunded",
        "refunded",
        "voided",
      ]),
      customerId: numericId.nullable(),
      checkoutToken: z.string().nullable(),
      sourceName: z.string(),
      landingSite: z.string().nullable(),
      referringSite: z.string().nullable(),
      discountCodes: z.array(
        z.object({
          code: z.string().min(1),
          amountPaise: paise,
          type: z.enum(["percentage", "fixed_amount", "shipping"]),
        }),
      ),
      lines: z
        .array(
          z.object({
            id: numericId,
            productId: numericId,
            variantId: numericId,
            title: z.string(),
            sku: z.string(),
            quantity: z.number().int().positive(),
            pricePaise: paise,
          }),
        )
        .min(1),
      refunds: z.array(
        z.object({
          id: numericId,
          createdAt: instant,
          lines: z.array(
            z.object({ lineItemId: numericId, quantity: z.number().int().positive(), subtotalPaise: paise }),
          ),
        }),
      ),
    }),
  ),
});

const googleAdsSchema = z.object({
  campaigns: z.array(
    z.object({
      id: numericId,
      name: z.string().min(1),
      status: z.enum(["ENABLED", "PAUSED", "REMOVED"]),
      channelType: z.enum(["SEARCH", "SHOPPING", "PERFORMANCE_MAX", "DISPLAY", "VIDEO"]),
      dailyBudgetPaise: paise,
    }),
  ),
  ads: z.array(
    z.object({
      id: numericId,
      adGroupId: numericId,
      campaignId: numericId,
      name: z.string(),
      status: z.enum(["ENABLED", "PAUSED", "REMOVED"]),
    }),
  ),
  adDaily: z.array(
    z.object({
      adId: numericId,
      date: day,
      spendPaise: paise,
      impressions: count,
      clicks: count,
      conversions: z.number().nonnegative(),
      conversionsValuePaise: paise,
    }),
  ),
  campaignDaily: z.array(z.object({ campaignId: numericId, date: day, budgetLostImpressionShare: share })),
  searchTerms: z.array(
    z.object({
      campaignId: numericId,
      adGroupId: numericId,
      date: day,
      searchTerm: z.string().min(1),
      status: z.enum(["ADDED", "EXCLUDED", "ADDED_EXCLUDED", "NONE"]),
      impressions: count,
      clicks: count,
      spendPaise: paise,
      conversions: z.number().nonnegative(),
    }),
  ),
});

const metaStatus = z.enum(["ACTIVE", "PAUSED", "ARCHIVED", "DELETED"]);

const metaSchema = z.object({
  campaigns: z.array(
    z.object({
      id: numericId,
      name: z.string().min(1),
      objective: z.string().min(1),
      status: metaStatus,
      dailyBudgetPaise: paise.nullable(),
      createdTime: instant,
    }),
  ),
  adsets: z.array(
    z.object({
      id: numericId,
      campaignId: numericId,
      name: z.string().min(1),
      status: metaStatus,
      dailyBudgetPaise: paise.nullable(),
      optimizationGoal: z.string().min(1),
    }),
  ),
  ads: z.array(
    z.object({
      id: numericId,
      adsetId: numericId,
      campaignId: numericId,
      creativeId: numericId,
      name: z.string().min(1),
      status: metaStatus,
      createdTime: instant,
    }),
  ),
  creatives: z.array(
    z.object({
      id: numericId,
      name: z.string().min(1),
      objectType: z.enum(["PHOTO", "VIDEO", "SHARE", "STATUS"]),
      title: z.string(),
      body: z.string(),
      cards: z.number().int().min(0),
      thumbnailUrl: z.url(),
    }),
  ),
  insights: z.array(
    z.object({
      adId: numericId,
      date: day,
      spendPaise: paise,
      impressions: count,
      reach: count,
      clicks: count,
      purchases: count,
      purchaseValuePaise: paise,
    }),
  ),
  customAudiences: z.array(
    z.object({
      id: numericId,
      name: z.string().min(1),
      description: z.string(),
      subtype: z.literal("CUSTOM"),
      approximateCount: count,
    }),
  ),
});

const metaAdLibrarySchema = z.array(
  z.object({
    id: numericId,
    pageId: numericId,
    pageName: z.string().min(1),
    creationTime: instant,
    deliveryStartTime: instant,
    deliveryStopTime: instant.nullable(),
    bodies: z.array(z.string()),
    linkTitles: z.array(z.string()),
    linkCaptions: z.array(z.string()),
    linkDescriptions: z.array(z.string()),
    publisherPlatforms: z.array(z.enum(["FACEBOOK", "INSTAGRAM", "AUDIENCE_NETWORK", "MESSENGER", "THREADS"])).min(1),
    mediaType: z.enum(["IMAGE", "VIDEO", "MEME", "NONE"]),
    languages: z.array(z.string().length(2)),
    reachedCountries: z.array(z.string().length(2)).min(1),
    euTotalReach: count.nullable(),
  }),
);

const whatsappSchema = z.object({
  templates: z.array(
    z.object({
      id: numericId,
      name: z.string().regex(/^[a-z0-9_]{1,512}$/),
      language: z.string().min(2),
      category: z.enum(["MARKETING", "UTILITY", "AUTHENTICATION"]),
      status: z.enum(["APPROVED", "PENDING", "REJECTED", "PAUSED", "DISABLED"]),
      bodyText: z.string(),
    }),
  ),
});

const ga4Schema = z.object({
  daily: z.array(
    z.object({
      date: day,
      sessionSource: z.string(),
      sessionMedium: z.string(),
      landingPage: z.string(),
      sessions: count,
      ecommercePurchases: count,
    }),
  ),
});

const citeladderSchema = z.object({
  runs: z.array(
    z.object({
      runId: z.string().min(1),
      week: day,
      topics: z.array(
        z.object({
          topic: z.string().min(1),
          mentionRate: share,
          ownedCitationRate: share,
          topCompetitor: z.string().nullable(),
          competitorRate: share.nullable(),
        }),
      ),
      sources: z.array(
        z.object({
          topic: z.string().min(1),
          url: z.url(),
          domain: z.string().min(1),
          owned: z.boolean(),
          citations: count,
        }),
      ),
      objections: z.array(z.object({ objection: z.string().min(1), pages: count, exampleUrls: z.array(z.url()) })),
    }),
  ),
});

export const accountsSchema = z.object({
  shopifyShop: z.string().regex(/^[a-z0-9-]+\.myshopify\.com$/),
  googleAdsCustomerId: numericId,
  metaAdAccountId: numericId,
  whatsappBusinessAccountId: numericId,
  whatsappPhoneNumberId: numericId,
  whatsappDisplayPhoneNumber: z.string().min(1),
  ga4PropertyId: numericId,
  citeladderProjectId: z.string().min(1),
});

export const datasetSchema = z.object({
  currency: z.literal("INR"),
  timeZone: z.string().min(1),
  accounts: accountsSchema,
  shopify: shopifySchema,
  googleAds: googleAdsSchema,
  meta: metaSchema,
  metaAdLibrary: metaAdLibrarySchema.default([]),
  whatsapp: whatsappSchema,
  ga4: ga4Schema,
  citeladder: citeladderSchema,
  amazonSp: amazonSpSchema.optional(),
  amazonAds: amazonAdsSchema.optional(),
});

export type MockDataset = z.infer<typeof datasetSchema>;
export type Accounts = z.infer<typeof accountsSchema>;
export type ShopifyOrder = MockDataset["shopify"]["orders"][number];
export type ShopifyCustomer = MockDataset["shopify"]["customers"][number];

export function parseDataset(input: unknown): MockDataset {
  return datasetSchema.parse(input);
}

export function loadSeedDataset(): MockDataset {
  return parseDataset(JSON.parse(readFileSync(new URL("../../fixtures/seed.json", import.meta.url), "utf8")));
}

export function emptyDataset(base: MockDataset): MockDataset {
  return {
    currency: base.currency,
    timeZone: base.timeZone,
    accounts: base.accounts,
    shopify: { locationId: base.shopify.locationId, products: [], customers: [], orders: [] },
    googleAds: { campaigns: [], ads: [], adDaily: [], campaignDaily: [], searchTerms: [] },
    meta: { campaigns: [], adsets: [], ads: [], creatives: [], insights: [], customAudiences: [] },
    metaAdLibrary: [],
    whatsapp: { templates: [] },
    ga4: { daily: [] },
    citeladder: { runs: [] },
  };
}
