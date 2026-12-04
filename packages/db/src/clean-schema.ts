import {
  AD_PLATFORMS,
  CHANNELS,
  COST_SOURCES,
  CONTACT_KEY_PATTERN,
  DEFAULT_CURRENCY,
  LANDING_SOURCES,
  LIMITS,
  MATCH_METHODS,
  MESSAGING_CHANNELS,
  PLATFORMS,
} from "@citeladder/core";
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { matches, maxBytes, nonNegative, oneOf } from "./sql-checks.ts";

export const CLEAN_TEMPLATE_SCHEMA = "c_template";

const paise = (name: string) => bigint(name, { mode: "number" });
const instant = (name: string) => timestamp(name, { withTimezone: true });
const day = (name: string) => date(name, { mode: "string" });
const texts = (name: string) =>
  text(name)
    .array()
    .notNull()
    .default(sql`'{}'::text[]`);

type Named = { readonly name: string };

function idBound(prefix: string, column: Named) {
  return check(`${prefix}_${column.name}_bytes`, maxBytes(column, LIMITS.externalIdBytes));
}

function rate(prefix: string, column: Named) {
  return check(`${prefix}_${column.name}_rate`, sql.raw(`"${column.name}" between 0 and 1`));
}

export function cleanTables(schemaName: string) {
  const clean = pgSchema(schemaName);

  const orders = clean.table(
    "orders",
    {
      orderId: text("order_id").primaryKey(),
      createdAt: instant("created_at").notNull(),
      totalPaise: paise("total_paise").notNull(),
      discountPaise: paise("discount_paise").notNull().default(0),
      discountCodes: texts("discount_codes"),
      currency: text("currency").notNull().default(DEFAULT_CURRENCY),
      landingSite: text("landing_site"),
      utmSource: text("utm_source"),
      utmMedium: text("utm_medium"),
      utmCampaign: text("utm_campaign"),
      referrerDomain: text("referrer_domain"),
      customerKey: text("customer_key"),
      financialStatus: text("financial_status").notNull(),
      cancelledAt: instant("cancelled_at"),
    },
    (t) => [
      idBound("orders", t.orderId),
      check("orders_money", nonNegative(t.totalPaise, t.discountPaise)),
      check("orders_customer_key", matches(t.customerKey, CONTACT_KEY_PATTERN)),
      check("orders_landing_site_bytes", maxBytes(t.landingSite, LIMITS.externalTextBytes)),
      index("orders_created_at").on(t.createdAt),
    ],
  );

  const orderLines = clean.table(
    "order_lines",
    {
      orderId: text("order_id").notNull(),
      lineNo: integer("line_no").notNull(),
      productId: text("product_id").notNull(),
      variantId: text("variant_id"),
      qty: integer("qty").notNull(),
      pricePaise: paise("price_paise").notNull(),
      refundedQty: integer("refunded_qty").notNull().default(0),
    },
    (t) => [
      primaryKey({ name: "order_lines_pk", columns: [t.orderId, t.lineNo] }),
      foreignKey({ name: "order_lines_order_fk", columns: [t.orderId], foreignColumns: [orders.orderId] }),
      check("order_lines_qty", sql.raw(`"qty" > 0 and "refunded_qty" between 0 and "qty"`)),
      check("order_lines_money", nonNegative(t.pricePaise)),
      idBound("order_lines", t.productId),
      index("order_lines_product").on(t.productId),
    ],
  );

  const products = clean.table(
    "products",
    {
      productId: text("product_id").primaryKey(),
      title: text("title").notNull(),
      handle: text("handle").notNull(),
      mrpPaise: paise("mrp_paise").notNull(),
      costPaise: paise("cost_paise"),
      costSource: text("cost_source", { enum: COST_SOURCES }),
      stock: integer("stock"),
      status: text("status").notNull(),
      imageUrl: text("image_url"),
      url: text("url"),
    },
    (t) => [
      idBound("products", t.productId),
      check("products_money", sql.raw(`"mrp_paise" >= 0 and "cost_paise" >= 0`)),
      check("products_cost_source", oneOf(t.costSource, COST_SOURCES)),
    ],
  );

  const campaigns = clean.table(
    "campaigns",
    {
      platform: text("platform", { enum: PLATFORMS }).notNull(),
      campaignId: text("campaign_id").notNull(),
      name: text("name").notNull(),
      objective: text("objective"),
      status: text("status").notNull(),
      dailyBudgetPaise: paise("daily_budget_paise"),
      utmCampaign: text("utm_campaign"),
      couponCode: text("coupon_code"),
      audience: text("audience"),
      scheduledAt: instant("scheduled_at"),
    },
    (t) => [
      primaryKey({ name: "campaigns_pk", columns: [t.platform, t.campaignId] }),
      check("campaigns_platform", oneOf(t.platform, PLATFORMS)),
      idBound("campaigns", t.campaignId),
      check("campaigns_utm_bytes", maxBytes(t.utmCampaign, LIMITS.externalIdBytes)),
      check("campaigns_coupon_bytes", maxBytes(t.couponCode, LIMITS.externalIdBytes)),
      check("campaigns_budget", nonNegative(t.dailyBudgetPaise)),
      check("campaigns_audience_bytes", maxBytes(t.audience, LIMITS.externalTextBytes)),
      index("campaigns_utm").on(sql`lower(${t.utmCampaign})`),
      index("campaigns_coupon").on(sql`upper(${t.couponCode})`),
    ],
  );

  const adDaily = clean.table(
    "ad_daily",
    {
      platform: text("platform", { enum: AD_PLATFORMS }).notNull(),
      campaignId: text("campaign_id").notNull(),
      adId: text("ad_id").notNull(),
      date: day("date").notNull(),
      spendPaise: paise("spend_paise").notNull(),
      impressions: bigint("impressions", { mode: "number" }).notNull(),
      reach: bigint("reach", { mode: "number" }),
      clicks: bigint("clicks", { mode: "number" }).notNull(),
      platformOrders: doublePrecision("platform_orders").notNull(),
      platformRevenuePaise: paise("platform_revenue_paise").notNull(),
      impressionShareLostBudget: doublePrecision("impression_share_lost_budget"),
    },
    (t) => [
      primaryKey({ name: "ad_daily_pk", columns: [t.platform, t.campaignId, t.adId, t.date] }),
      check("ad_daily_platform", oneOf(t.platform, AD_PLATFORMS)),
      check(
        "ad_daily_metrics",
        nonNegative(t.spendPaise, t.impressions, t.clicks, t.platformOrders, t.platformRevenuePaise),
      ),
      check("ad_daily_reach", nonNegative(t.reach)),
      check("ad_daily_platform_orders_finite", sql.raw(`"platform_orders" < 'Infinity'::double precision`)),
      rate("ad_daily", t.impressionShareLostBudget),
      idBound("ad_daily", t.adId),
      idBound("ad_daily", t.campaignId),
      index("ad_daily_date").on(t.date),
    ],
  );

  const creatives = clean.table(
    "creatives",
    {
      platform: text("platform", { enum: PLATFORMS }).notNull(),
      creativeId: text("creative_id").notNull(),
      name: text("name").notNull(),
      format: text("format").notNull(),
      channel: text("channel", { enum: CHANNELS }).notNull(),
      firstSeen: day("first_seen"),
      assetUrl: text("asset_url"),
    },
    (t) => [
      primaryKey({ name: "creatives_pk", columns: [t.platform, t.creativeId] }),
      check("creatives_platform", oneOf(t.platform, PLATFORMS)),
      check("creatives_channel", oneOf(t.channel, CHANNELS)),
      idBound("creatives", t.creativeId),
    ],
  );

  const creativeDaily = clean.table(
    "creative_daily",
    {
      platform: text("platform", { enum: PLATFORMS }).notNull(),
      creativeId: text("creative_id").notNull(),
      date: day("date").notNull(),
      spendPaise: paise("spend_paise").notNull(),
      impressions: bigint("impressions", { mode: "number" }).notNull(),
      clicks: bigint("clicks", { mode: "number" }).notNull(),
      ctr: doublePrecision("ctr"),
    },
    (t) => [
      primaryKey({ name: "creative_daily_pk", columns: [t.platform, t.creativeId, t.date] }),
      foreignKey({
        name: "creative_daily_creative_fk",
        columns: [t.platform, t.creativeId],
        foreignColumns: [creatives.platform, creatives.creativeId],
      }),
      check("creative_daily_metrics", nonNegative(t.spendPaise, t.impressions, t.clicks)),
      rate("creative_daily", t.ctr),
    ],
  );

  const orderAttribution = clean.table(
    "order_attribution",
    {
      orderId: text("order_id").primaryKey(),
      channel: text("channel", { enum: CHANNELS }),
      platform: text("platform", { enum: PLATFORMS }),
      campaignId: text("campaign_id"),
      method: text("method", { enum: MATCH_METHODS }).notNull(),
      landingSource: text("landing_source", { enum: LANDING_SOURCES }).notNull(),
    },
    (t) => [
      foreignKey({ name: "order_attribution_order_fk", columns: [t.orderId], foreignColumns: [orders.orderId] }),
      check("order_attribution_channel", oneOf(t.channel, CHANNELS)),
      check("order_attribution_platform", oneOf(t.platform, PLATFORMS)),
      check("order_attribution_method", oneOf(t.method, MATCH_METHODS)),
      check("order_attribution_landing", oneOf(t.landingSource, LANDING_SOURCES)),
      check(
        "order_attribution_matched",
        sql.raw(
          `("method" = 'none' and "campaign_id" is null and "channel" is null) or ("method" <> 'none' and "campaign_id" is not null and "channel" is not null and "platform" is not null)`,
        ),
      ),
    ],
  );

  const contacts = clean.table(
    "contacts",
    {
      contactKey: text("contact_key").primaryKey(),
      emailOptIn: boolean("email_opt_in").notNull().default(false),
      waOptIn: boolean("wa_opt_in").notNull().default(false),
      consentAt: instant("consent_at"),
      consentSource: text("consent_source"),
      ordersCount: integer("orders_count").notNull().default(0),
      spentPaise: paise("spent_paise").notNull().default(0),
      lastOrderAt: instant("last_order_at"),
      city: text("city"),
      segments: texts("segments"),
    },
    (t) => [
      check("contacts_contact_key", matches(t.contactKey, CONTACT_KEY_PATTERN)),
      check("contacts_totals", nonNegative(t.ordersCount, t.spentPaise)),
    ],
  );

  const segments = clean.table(
    "segments",
    {
      segmentId: text("segment_id").primaryKey(),
      name: text("name").notNull(),
      rule: jsonb("rule").notNull().default({}),
      size: integer("size"),
      emailReachable: integer("email_reachable"),
      waReachable: integer("wa_reachable"),
      adAudienceRef: text("ad_audience_ref"),
      flows: texts("flows"),
    },
    (t) => [
      idBound("segments", t.segmentId),
      check("segments_counts", nonNegative(t.size, t.emailReachable, t.waReachable)),
    ],
  );

  const messagingDaily = clean.table(
    "messaging_daily",
    {
      channel: text("channel", { enum: MESSAGING_CHANNELS }).notNull(),
      campaignRef: text("campaign_ref").notNull(),
      date: day("date").notNull(),
      sent: integer("sent").notNull().default(0),
      delivered: integer("delivered").notNull().default(0),
      opened: integer("opened"),
      clicked: integer("clicked").notNull().default(0),
      orders: integer("orders").notNull().default(0),
      revenuePaise: paise("revenue_paise").notNull().default(0),
      costPaise: paise("cost_paise").notNull().default(0),
    },
    (t) => [
      primaryKey({ name: "messaging_daily_pk", columns: [t.channel, t.campaignRef, t.date] }),
      check("messaging_daily_channel", oneOf(t.channel, MESSAGING_CHANNELS)),
      check(
        "messaging_daily_metrics",
        nonNegative(t.sent, t.delivered, t.clicked, t.orders, t.revenuePaise, t.costPaise),
      ),
      check("messaging_daily_opened", nonNegative(t.opened)),
      idBound("messaging_daily", t.campaignRef),
    ],
  );

  const flowStepsDaily = clean.table(
    "flow_steps_daily",
    {
      flowRef: text("flow_ref").notNull(),
      stepRef: text("step_ref").notNull(),
      date: day("date").notNull(),
      entered: integer("entered").notNull().default(0),
      completed: integer("completed").notNull().default(0),
      orders: integer("orders").notNull().default(0),
      revenuePaise: paise("revenue_paise").notNull().default(0),
    },
    (t) => [
      primaryKey({ name: "flow_steps_daily_pk", columns: [t.flowRef, t.stepRef, t.date] }),
      check("flow_steps_daily_metrics", nonNegative(t.entered, t.completed, t.orders, t.revenuePaise)),
      idBound("flow_steps_daily", t.flowRef),
      idBound("flow_steps_daily", t.stepRef),
    ],
  );

  const flows = clean.table(
    "flows",
    {
      flowRef: text("flow_ref").primaryKey(),
      workflowId: text("workflow_id").notNull(),
      name: text("name").notNull(),
      template: text("template"),
      active: boolean("active").notNull(),
      params: jsonb("params"),
      syncedAt: instant("synced_at").notNull().defaultNow(),
    },
    (t) => [idBound("flows", t.flowRef), idBound("flows", t.workflowId)],
  );

  const socialPosts = clean.table(
    "social_posts",
    {
      postId: text("post_id").primaryKey(),
      channel: text("channel").notNull(),
      title: text("title"),
      campaignRef: text("campaign_ref"),
      scheduledAt: instant("scheduled_at"),
      publishedAt: instant("published_at"),
      reach: integer("reach"),
      clicks: integer("clicks"),
    },
    (t) => [
      idBound("social_posts", t.postId),
      idBound("social_posts", t.campaignRef),
      check("social_posts_title_bytes", maxBytes(t.title, LIMITS.externalTextBytes)),
      check("social_posts_metrics", nonNegative(t.reach, t.clicks)),
      index("social_posts_scheduled_at").on(t.scheduledAt),
    ],
  );

  const feedIssues = clean.table(
    "feed_issues",
    {
      source: text("source").notNull(),
      itemRef: text("item_ref").notNull(),
      issue: text("issue").notNull(),
      detail: text("detail"),
      firstSeen: instant("first_seen").notNull(),
      lastSeen: instant("last_seen").notNull(),
    },
    (t) => [
      primaryKey({ name: "feed_issues_pk", columns: [t.source, t.itemRef, t.issue] }),
      idBound("feed_issues", t.source),
      idBound("feed_issues", t.itemRef),
      idBound("feed_issues", t.issue),
    ],
  );

  const visibilityWeekly = clean.table(
    "visibility_weekly",
    {
      topic: text("topic").notNull(),
      week: day("week").notNull(),
      mentionRate: doublePrecision("mention_rate").notNull(),
      ownedCitationRate: doublePrecision("owned_citation_rate").notNull(),
      topCompetitor: text("top_competitor"),
      competitorRate: doublePrecision("competitor_rate"),
    },
    (t) => [
      primaryKey({ name: "visibility_weekly_pk", columns: [t.topic, t.week] }),
      idBound("visibility_weekly", t.topic),
      rate("visibility_weekly", t.mentionRate),
      rate("visibility_weekly", t.ownedCitationRate),
      rate("visibility_weekly", t.competitorRate),
    ],
  );

  const aiReferralsDaily = clean.table(
    "ai_referrals_daily",
    {
      sourceDomain: text("source_domain").notNull(),
      date: day("date").notNull(),
      sessions: integer("sessions").notNull().default(0),
      orders: integer("orders").notNull().default(0),
    },
    (t) => [
      primaryKey({ name: "ai_referrals_daily_pk", columns: [t.sourceDomain, t.date] }),
      idBound("ai_referrals_daily", t.sourceDomain),
      check("ai_referrals_daily_metrics", nonNegative(t.sessions, t.orders)),
    ],
  );

  return {
    orders,
    orderLines,
    products,
    campaigns,
    adDaily,
    creatives,
    creativeDaily,
    orderAttribution,
    contacts,
    segments,
    messagingDaily,
    flowStepsDaily,
    flows,
    socialPosts,
    feedIssues,
    visibilityWeekly,
    aiReferralsDaily,
  };
}

export type CleanTables = ReturnType<typeof cleanTables>;
