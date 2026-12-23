import {
  LISTING_STATUSES,
  MARKETPLACE_AD_PLATFORMS,
  MARKETPLACE_CHANNELS,
  REPORT_IMPORT_STATES,
  SALES_CHANNELS,
  type SalesChannel,
} from "@citeladder/core";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "./connection.ts";
import { cleanObject, viewCall, type InsightQuery } from "./insights.ts";

const int = z.coerce.number().int();
const nullableInt = int.nullable();
const day = z.string().nullable();

const mixSchema = z
  .object({
    channel: z.enum(SALES_CHANNELS),
    orders: int,
    units: int,
    revenue_paise: int,
    revenue_share: z.coerce.number().nullable(),
    fees_paise: nullableInt,
    ad_spend_paise: nullableInt,
    margin_paise: nullableInt,
    out_of_stock_listings: nullableInt,
    last_order_on: day,
  })
  .transform((row) => ({
    channel: row.channel,
    orders: row.orders,
    units: row.units,
    revenuePaise: row.revenue_paise,
    revenueShare: row.revenue_share,
    feesPaise: row.fees_paise,
    adSpendPaise: row.ad_spend_paise,
    marginPaise: row.margin_paise,
    stockOuts: row.out_of_stock_listings,
    lastOrderOn: row.last_order_on,
  }));
export type ChannelMix = z.output<typeof mixSchema>;

const channelProductSchema = z
  .object({
    channel: z.enum(SALES_CHANNELS),
    product_id: z.string(),
    title: z.string().nullable(),
    cost_paise: nullableInt,
    units: int,
    revenue_paise: int,
    fees_paise: nullableInt,
    ad_spend_paise: nullableInt,
    margin_paise: nullableInt,
  })
  .transform((row) => ({
    channel: row.channel,
    productId: row.product_id,
    title: row.title ?? row.product_id,
    costPaise: row.cost_paise,
    units: row.units,
    revenuePaise: row.revenue_paise,
    feesPaise: row.fees_paise,
    adSpendPaise: row.ad_spend_paise,
    marginPaise: row.margin_paise,
  }));
export type ChannelProduct = z.output<typeof channelProductSchema>;

const adSchema = z
  .object({
    platform: z.enum(MARKETPLACE_AD_PLATFORMS),
    campaign_id: z.string(),
    name: z.string().nullable(),
    spend_paise: int,
    clicks: int,
    orders: z.coerce.number(),
    sales_paise: int,
  })
  .transform((row) => ({
    platform: row.platform,
    campaignId: row.campaign_id,
    name: row.name ?? row.campaign_id,
    spendPaise: row.spend_paise,
    clicks: row.clicks,
    orders: row.orders,
    salesPaise: row.sales_paise,
  }));
export type MarketplaceAd = z.output<typeof adSchema>;

const listingSchema = z
  .object({
    channel: z.enum(SALES_CHANNELS),
    product_id: z.string(),
    title: z.string(),
    channel_product_id: z.string(),
    price_paise: int,
    site_price_paise: int,
    stock: nullableInt,
    status: z.enum(LISTING_STATUSES),
    image_count: nullableInt,
  })
  .transform((row) => ({
    channel: row.channel,
    productId: row.product_id,
    title: row.title,
    channelProductId: row.channel_product_id,
    pricePaise: row.price_paise,
    sitePricePaise: row.site_price_paise,
    stock: row.stock,
    status: row.status,
    imageCount: row.image_count,
  }));
export type ListingRow = z.output<typeof listingSchema>;

const rejectionSchema = z.object({ row: int, reason: z.string() });

const importSchema = z
  .object({
    import_id: z.string(),
    channel: z.enum(SALES_CHANNELS),
    report_type: z.string(),
    period_from: z.string(),
    period_to: z.string(),
    state: z.enum(REPORT_IMPORT_STATES),
    rows_read: int,
    rows_rejected: int,
    rejections: z.array(rejectionSchema),
    uploaded_by: z.string(),
    uploaded_at: z.coerce.date(),
  })
  .transform((row) => ({
    importId: row.import_id,
    channel: row.channel,
    reportType: row.report_type,
    periodFrom: row.period_from,
    periodTo: row.period_to,
    state: row.state,
    rowsRead: row.rows_read,
    rowsRejected: row.rows_rejected,
    rejections: row.rejections,
    uploadedBy: row.uploaded_by,
    uploadedAt: row.uploaded_at,
  }));
export type ReportImportRow = z.output<typeof importSchema>;

export type MarketplacesData = {
  readonly mix: readonly ChannelMix[];
  readonly products: readonly ChannelProduct[];
  readonly ads: readonly MarketplaceAd[];
  readonly listings: readonly ListingRow[];
  readonly listingsTruncated: boolean;
  readonly imports: readonly ReportImportRow[];
};

const IMPORT_ROWS = 50;
const LISTING_ROWS = 500;

export async function channelMix(db: Database, query: InsightQuery): Promise<ChannelMix[]> {
  const rows = await db.execute(sql`select * from ${viewCall(query, "v_channel_mix", query.period)}`);
  return rows.map((row) => mixSchema.parse(row));
}

const channelRowSchema = z.object({ channel: z.enum(SALES_CHANNELS) }).transform((row) => row.channel);

export async function salesChannels(db: Database, query: InsightQuery): Promise<SalesChannel[]> {
  const rows = await db.execute(sql`select channel from ${viewCall(query, "v_home_kpis_by_channel", query.period)}`);
  return rows.map((row) => channelRowSchema.parse(row));
}

export async function channelProducts(
  db: Database,
  query: InsightQuery & { readonly channel?: SalesChannel },
): Promise<ChannelProduct[]> {
  const only = query.channel === undefined ? sql`` : sql`where channel = ${query.channel}`;
  const rows = await db.execute(sql`
    select * from ${viewCall(query, "v_product_margin_by_channel", query.period)} ${only}
    order by channel, margin_paise asc nulls last, title`);
  return rows.map((row) => channelProductSchema.parse(row));
}

export async function marketplaceAds(db: Database, query: InsightQuery): Promise<MarketplaceAd[]> {
  const platforms = sql.join(
    MARKETPLACE_AD_PLATFORMS.map((platform) => sql`${platform}`),
    sql`, `,
  );
  const rows = await db.execute(sql`
    select a.platform, a.campaign_id, max(c.name) as name, sum(a.spend_paise) as spend_paise,
      sum(a.clicks) as clicks, sum(a.platform_orders) as orders, sum(a.platform_revenue_paise) as sales_paise
    from ${cleanObject(query.clientId, "ad_daily")} a
    left join ${cleanObject(query.clientId, "campaigns")} c
      on c.platform = a.platform and c.campaign_id = a.campaign_id
    where a.platform in (${platforms}) and a.date >= ${query.period.from}::date and a.date <= ${query.period.to}::date
    group by a.platform, a.campaign_id
    order by sum(a.spend_paise) desc, a.campaign_id`);
  return rows.map((row) => adSchema.parse(row));
}

async function listings(db: Database, clientId: string): Promise<{ rows: ListingRow[]; truncated: boolean }> {
  const rows = await db.execute(sql`
    select l.channel, l.product_id, coalesce(l.title, p.title) as title, l.channel_product_id, l.price_paise,
      p.mrp_paise as site_price_paise, l.stock, l.status, l.image_count
    from ${cleanObject(clientId, "listings")} l
    join ${cleanObject(clientId, "products")} p using (product_id)
    order by l.channel, l.status <> 'active' desc, title
    limit ${LISTING_ROWS + 1}`);
  const parsed = rows.map((row) => listingSchema.parse(row));
  return { rows: parsed.slice(0, LISTING_ROWS), truncated: parsed.length > LISTING_ROWS };
}

export async function reportImports(db: Database, clientId: string): Promise<ReportImportRow[]> {
  const rows = await db.execute(sql`
    select import_id, channel, report_type, period_from::text, period_to::text, state, rows_read, rows_rejected,
      rejections, uploaded_by, uploaded_at
    from ${cleanObject(clientId, "report_imports")}
    order by uploaded_at desc
    limit ${IMPORT_ROWS}`);
  return rows.map((row) => importSchema.parse(row));
}

const channelDaySchema = z
  .object({ channel: z.enum(MARKETPLACE_CHANNELS), last_on: z.string() })
  .transform((row) => ({ channel: row.channel, lastOn: row.last_on }));
export type ChannelDay = z.output<typeof channelDaySchema>;

export async function marketplaceDataDays(
  db: Database,
  client: { readonly clientId: string; readonly timeZone: string },
): Promise<ChannelDay[]> {
  const channels = sql.join(
    MARKETPLACE_CHANNELS.map((channel) => sql`${channel}`),
    sql`, `,
  );
  const rows = await db.execute(sql`
    select channel, last_on::text as last_on
    from unnest(array[${channels}]::text[]) with ordinality as c (channel, position)
    cross join lateral (
      select greatest(
        (
          select (max(o.created_at) at time zone ${client.timeZone})::date
          from ${cleanObject(client.clientId, "orders")} o where o.channel = c.channel
        ),
        (
          select max(r.period_to) - 1 from ${cleanObject(client.clientId, "report_imports")} r
          where r.channel = c.channel and r.state = 'imported' and r.rows_read > 0
        )
      ) as last_on
    ) newest
    where last_on is not null
    order by position`);
  return rows.map((row) => channelDaySchema.parse(row));
}

const periodSchema = z
  .object({ channel: z.enum(SALES_CHANNELS), report_type: z.string(), period_from: z.string(), period_to: z.string() })
  .transform((row) => ({
    channel: row.channel,
    reportType: row.report_type,
    periodFrom: row.period_from,
    periodTo: row.period_to,
  }));
export type ImportedPeriod = z.output<typeof periodSchema>;

export async function importedPeriods(db: Database, clientId: string): Promise<ImportedPeriod[]> {
  const rows = await db.execute(sql`
    select channel, report_type, period_from::text, period_to::text
    from ${cleanObject(clientId, "report_imports")}
    where state = 'imported'
    order by channel, report_type, period_from`);
  return rows.map((row) => periodSchema.parse(row));
}

export async function marketplacesData(db: Database, query: InsightQuery): Promise<MarketplacesData> {
  const [mix, products, ads, listed, imports] = await Promise.all([
    channelMix(db, query),
    channelProducts(db, query),
    marketplaceAds(db, query),
    listings(db, query.clientId),
    reportImports(db, query.clientId),
  ]);
  return { mix, products, ads, listings: listed.rows, listingsTruncated: listed.truncated, imports };
}
