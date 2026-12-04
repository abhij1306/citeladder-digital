import { generateDemo, type DemoData } from "../../fixtures/generate.ts";
import type { MockDataset, ShopifyOrder } from "./dataset.ts";
import { rupees } from "./platform.ts";
import { adJson, campaignJson, creativeJson } from "./routes/meta.ts";
import { customerJson, orderJson, productJson } from "./routes/shopify.ts";

export type { DemoData } from "../../fixtures/generate.ts";

export const AIRBYTE_SOURCES = ["shopify", "facebook_marketing", "google_ads"] as const;
export type AirbyteSource = (typeof AIRBYTE_SOURCES)[number];

export type AirbyteRecord = { readonly key: string; readonly data: Readonly<Record<string, unknown>> };
export type AirbyteStream = {
  readonly source: AirbyteSource;
  readonly stream: string;
  readonly records: readonly AirbyteRecord[];
};

const MICROS_PER_PAISE = 10_000;

let demo: DemoData | undefined;

export function demoData(): DemoData {
  demo ??= generateDemo();
  return demo;
}

function utmTags(source: string, medium: string, campaign: string | null): string | null {
  return campaign === null ? null : `utm_source=${source}&utm_medium=${medium}&utm_campaign=${campaign}`;
}

function utmOf(data: DemoData, platform: "meta" | "google"): ReadonlyMap<string, string | null> {
  return new Map(
    data.campaigns
      .filter((campaign) => campaign.platform === platform)
      .map((campaign) => [campaign.campaignId, campaign.utmCampaign]),
  );
}

function shopifyStreams(data: DemoData): AirbyteStream[] {
  const shop = data.dataset.shopify;
  const ordersByCustomer = new Map<string, ShopifyOrder[]>();
  for (const order of shop.orders) {
    if (order.customerId === null) continue;
    const own = ordersByCustomer.get(order.customerId);
    if (own === undefined) ordersByCustomer.set(order.customerId, [order]);
    else own.push(order);
  }
  const customerOf = new Map(shop.customers.map((customer) => [customer.id, customer]));
  const scopedTo = (order: ShopifyOrder): MockDataset => {
    const customer = customerOf.get(order.customerId ?? "");
    return {
      ...data.dataset,
      shopify: {
        ...shop,
        customers: customer === undefined ? [] : [customer],
        orders: customer === undefined ? [] : (ordersByCustomer.get(customer.id) ?? []),
      },
    };
  };
  const costBySku = new Map(data.costSheet.map((row) => [row.sku, row.costPaise]));
  const variants = shop.products.flatMap((product) => product.variants);
  const stream = (name: string, records: AirbyteRecord[]): AirbyteStream => ({
    source: "shopify",
    stream: name,
    records,
  });
  return [
    stream(
      "orders",
      shop.orders.map((order) => ({ key: order.id, data: orderJson(order, scopedTo(order)) })),
    ),
    stream(
      "products",
      shop.products.map((product) => ({ key: product.id, data: productJson(product) })),
    ),
    stream(
      "customers",
      shop.customers.map((customer) => ({
        key: customer.id,
        data: customerJson(customer, ordersByCustomer.get(customer.id) ?? []),
      })),
    ),
    stream(
      "inventory_items",
      variants.map((variant) => {
        const cost = costBySku.get(variant.sku);
        return {
          key: variant.inventoryItemId,
          data: {
            id: Number(variant.inventoryItemId),
            sku: variant.sku,
            cost: cost === undefined ? null : rupees(cost),
            tracked: true,
          },
        };
      }),
    ),
  ];
}

function metaStreams(data: DemoData): AirbyteStream[] {
  const meta = data.dataset.meta;
  const account = data.dataset.accounts.metaAdAccountId;
  const utm = utmOf(data, "meta");
  const adOf = new Map(meta.ads.map((ad) => [ad.id, ad]));
  const campaignOfCreative = new Map(meta.ads.toReversed().map((ad) => [ad.creativeId, ad.campaignId]));
  const stream = (name: string, records: AirbyteRecord[]): AirbyteStream => ({
    source: "facebook_marketing",
    stream: name,
    records,
  });
  return [
    stream(
      "campaigns",
      meta.campaigns.map((campaign) => ({ key: campaign.id, data: campaignJson(campaign, account) })),
    ),
    stream(
      "ads",
      meta.ads.map((ad) => ({ key: ad.id, data: adJson(ad, account) })),
    ),
    stream(
      "ad_creatives",
      meta.creatives.map((creative) => ({
        key: creative.id,
        data: {
          ...creativeJson(creative),
          account_id: account,
          url_tags: utmTags("facebook", "paid_social", utm.get(campaignOfCreative.get(creative.id) ?? "") ?? null),
        },
      })),
    ),
    stream(
      "ads_insights",
      meta.insights.map((row) => {
        const ad = adOf.get(row.adId);
        return {
          key: `${row.adId}|${row.date}`,
          data: {
            account_id: account,
            campaign_id: ad?.campaignId ?? null,
            adset_id: ad?.adsetId ?? null,
            ad_id: row.adId,
            date_start: row.date,
            date_stop: row.date,
            spend: row.spendPaise / 100,
            impressions: row.impressions,
            reach: row.reach,
            clicks: row.clicks,
            actions: [{ action_type: "purchase", value: row.purchases }],
            action_values: [{ action_type: "purchase", value: row.purchaseValuePaise / 100 }],
          },
        };
      }),
    ),
  ];
}

function googleStreams(data: DemoData): AirbyteStream[] {
  const google: MockDataset["googleAds"] = data.dataset.googleAds;
  const utm = utmOf(data, "google");
  const campaignOf = new Map(google.campaigns.map((campaign) => [campaign.id, campaign]));
  const adOf = new Map(google.ads.map((ad) => [ad.id, ad]));
  const stream = (name: string, records: AirbyteRecord[]): AirbyteStream => ({
    source: "google_ads",
    stream: name,
    records,
  });
  return [
    stream(
      "campaign",
      google.campaignDaily.map((row) => {
        const campaign = campaignOf.get(row.campaignId);
        return {
          key: `${row.campaignId}|${row.date}`,
          data: {
            "campaign.id": Number(row.campaignId),
            "campaign.name": campaign?.name ?? null,
            "campaign.status": campaign?.status ?? null,
            "campaign.advertising_channel_type": campaign?.channelType ?? null,
            "campaign.final_url_suffix": utmTags("google", "cpc", utm.get(row.campaignId) ?? null),
            "campaign_budget.amount_micros": (campaign?.dailyBudgetPaise ?? 0) * MICROS_PER_PAISE,
            "segments.date": row.date,
            "metrics.search_budget_lost_impression_share": row.budgetLostImpressionShare,
          },
        };
      }),
    ),
    stream(
      "ad_group_ad",
      google.adDaily.map((row) => {
        const ad = adOf.get(row.adId);
        return {
          key: `${row.adId}|${row.date}`,
          data: {
            "campaign.id": Number(ad?.campaignId ?? 0),
            "ad_group.id": Number(ad?.adGroupId ?? 0),
            "ad_group_ad.ad.id": Number(row.adId),
            "ad_group_ad.ad.name": ad?.name ?? null,
            "ad_group_ad.status": ad?.status ?? null,
            "segments.date": row.date,
            "metrics.cost_micros": row.spendPaise * MICROS_PER_PAISE,
            "metrics.impressions": row.impressions,
            "metrics.clicks": row.clicks,
            "metrics.conversions": row.conversions,
            "metrics.conversions_value": row.conversionsValuePaise / 100,
          },
        };
      }),
    ),
  ];
}

export function airbyteStreams(data: DemoData, source: AirbyteSource): readonly AirbyteStream[] {
  switch (source) {
    case "shopify":
      return shopifyStreams(data);
    case "facebook_marketing":
      return metaStreams(data);
    case "google_ads":
      return googleStreams(data);
    default: {
      const unreachable: never = source;
      return unreachable;
    }
  }
}
