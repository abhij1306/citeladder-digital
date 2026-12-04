import { readFileSync } from "node:fs";
import { z } from "zod";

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
  ga4PropertyId: numericId,
  citeladderProjectId: z.string().min(1),
});

export const datasetSchema = z.object({
  currency: z.literal("INR"),
  timeZone: z.string().min(1),
  accounts: accountsSchema,
  shopify: shopifySchema,
  ga4: ga4Schema,
  citeladder: citeladderSchema,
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
    ga4: { daily: [] },
    citeladder: { runs: [] },
  };
}
