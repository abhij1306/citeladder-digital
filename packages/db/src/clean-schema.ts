import {
  CAMPAIGN_PLATFORMS,
  CHANNEL_MATCH_STATUSES,
  CHANNELS,
  COST_SOURCES,
  CONTACT_KEY_PATTERN,
  DEFAULT_CURRENCY,
  LANDING_DEVICES,
  LANDING_EVENTS,
  LANDING_SOURCES,
  LEAD_MATCH_METHODS,
  LEAD_ORIGINS,
  LEAD_RECORD_SOURCES,
  LEAD_STAGES,
  LIMITS,
  LISTING_STATUSES,
  MARKETPLACE_AD_PLATFORMS,
  MARKETPLACE_CHANNELS,
  MATCH_METHODS,
  MESSAGING_CHANNELS,
  PLATFORMS,
  REPORT_IMPORT_STATES,
  SALES_CHANNELS,
  WAREHOUSE_AD_PLATFORMS,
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
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { literal, matches, maxBytes, nonNegative, oneOf } from "./sql-checks.ts";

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

const MARKETPLACE_AD_LIST = MARKETPLACE_AD_PLATFORMS.map(literal).join(", ");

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
      channel: text("channel", { enum: SALES_CHANNELS }).notNull().default("shopify"),
      regionState: text("region_state"),
    },
    (t) => [
      idBound("orders", t.orderId),
      check("orders_channel", oneOf(t.channel, SALES_CHANNELS)),
      check("orders_region_state_bytes", maxBytes(t.regionState, LIMITS.externalIdBytes)),
      check(
        "orders_marketplace_buyer_free",
        sql.raw(
          `"channel" = 'shopify' or ("customer_key" is null and "landing_site" is null and "referrer_domain" is null)`,
        ),
      ),
      index("orders_channel_created_at").on(t.channel, t.createdAt),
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
      platform: text("platform", { enum: CAMPAIGN_PLATFORMS }).notNull(),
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
      check("campaigns_platform", oneOf(t.platform, CAMPAIGN_PLATFORMS)),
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
      platform: text("platform", { enum: WAREHOUSE_AD_PLATFORMS }).notNull(),
      campaignId: text("campaign_id").notNull(),
      adId: text("ad_id").notNull(),
      date: day("date").notNull(),
      spendPaise: paise("spend_paise").notNull(),
      impressions: bigint("impressions", { mode: "number" }).notNull(),
      reach: bigint("reach", { mode: "number" }),
      clicks: bigint("clicks", { mode: "number" }).notNull(),
      platformOrders: doublePrecision("platform_orders").notNull(),
      platformRevenuePaise: paise("platform_revenue_paise").notNull(),
      platformLeads: doublePrecision("platform_leads"),
      impressionShareLostBudget: doublePrecision("impression_share_lost_budget"),
      productId: text("product_id"),
    },
    (t) => [
      primaryKey({ name: "ad_daily_pk", columns: [t.platform, t.campaignId, t.adId, t.date] }),
      check("ad_daily_platform", oneOf(t.platform, WAREHOUSE_AD_PLATFORMS)),
      check("ad_daily_product", sql.raw(`"product_id" is null or "platform" in (${MARKETPLACE_AD_LIST})`)),
      idBound("ad_daily", t.productId),
      check(
        "ad_daily_metrics",
        nonNegative(t.spendPaise, t.impressions, t.clicks, t.platformOrders, t.platformRevenuePaise),
      ),
      check("ad_daily_reach", nonNegative(t.reach)),
      check(
        "ad_daily_platform_leads",
        sql.raw(`"platform_leads" >= 0 and "platform_leads" < 'Infinity'::double precision`),
      ),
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
      title: text("title"),
      body: text("body"),
    },
    (t) => [
      primaryKey({ name: "creatives_pk", columns: [t.platform, t.creativeId] }),
      check("creatives_title_bytes", maxBytes(t.title, LIMITS.externalTextBytes)),
      check("creatives_body_bytes", maxBytes(t.body, LIMITS.externalTextBytes)),
      check("creatives_platform", oneOf(t.platform, PLATFORMS)),
      check("creatives_channel", oneOf(t.channel, CHANNELS)),
      idBound("creatives", t.creativeId),
    ],
  );

  const creativeAds = clean.table(
    "creative_ads",
    {
      platform: text("platform", { enum: PLATFORMS }).notNull(),
      adId: text("ad_id").notNull(),
      creativeId: text("creative_id").notNull(),
      changedOn: date("changed_on"),
    },
    (t) => [
      primaryKey({ name: "creative_ads_pk", columns: [t.platform, t.adId] }),
      foreignKey({
        name: "creative_ads_creative_fk",
        columns: [t.platform, t.creativeId],
        foreignColumns: [creatives.platform, creatives.creativeId],
      }),
      idBound("creative_ads", t.adId),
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
      index("contacts_opted_in_consent_at").on(t.consentAt).where(sql.raw(`"email_opt_in" or "wa_opt_in"`)),
      index("contacts_last_order_at").on(t.lastOrderAt.desc().nullsLast()),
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

  const productChannelMap = clean.table(
    "product_channel_map",
    {
      channel: text("channel", { enum: MARKETPLACE_CHANNELS }).notNull(),
      channelProductId: text("channel_product_id").notNull(),
      productId: text("product_id"),
      matchStatus: text("match_status", { enum: CHANNEL_MATCH_STATUSES }).notNull(),
      updatedAt: instant("updated_at").notNull().defaultNow(),
    },
    (t) => [
      primaryKey({ name: "product_channel_map_pk", columns: [t.channel, t.channelProductId] }),
      foreignKey({
        name: "product_channel_map_product_fk",
        columns: [t.productId],
        foreignColumns: [products.productId],
      }),
      check("product_channel_map_channel", oneOf(t.channel, MARKETPLACE_CHANNELS)),
      check("product_channel_map_status", oneOf(t.matchStatus, CHANNEL_MATCH_STATUSES)),
      check("product_channel_map_matched", sql.raw(`("match_status" = 'unmatched') = ("product_id" is null)`)),
      idBound("product_channel_map", t.channelProductId),
      index("product_channel_map_product").on(t.productId, t.channel),
    ],
  );

  const listings = clean.table(
    "listings",
    {
      channel: text("channel", { enum: MARKETPLACE_CHANNELS }).notNull(),
      productId: text("product_id").notNull(),
      channelProductId: text("channel_product_id").notNull(),
      pricePaise: paise("price_paise").notNull(),
      mrpPaise: paise("mrp_paise").notNull(),
      stock: integer("stock"),
      status: text("status", { enum: LISTING_STATUSES }).notNull(),
      available: boolean("available"),
      title: text("title"),
      bulletPoints: texts("bullet_points"),
      imageCount: integer("image_count"),
      observedAt: instant("observed_at").notNull(),
    },
    (t) => [
      primaryKey({ name: "listings_pk", columns: [t.channel, t.productId] }),
      foreignKey({ name: "listings_product_fk", columns: [t.productId], foreignColumns: [products.productId] }),
      check("listings_channel", oneOf(t.channel, MARKETPLACE_CHANNELS)),
      check("listings_status", oneOf(t.status, LISTING_STATUSES)),
      check("listings_money", nonNegative(t.pricePaise, t.mrpPaise)),
      check("listings_counts", nonNegative(t.stock, t.imageCount)),
      check("listings_title_bytes", maxBytes(t.title, LIMITS.externalTextBytes)),
      idBound("listings", t.channelProductId),
    ],
  );

  const marketplaceFees = clean.table(
    "marketplace_fees",
    {
      feeId: text("fee_id").primaryKey(),
      channel: text("channel", { enum: MARKETPLACE_CHANNELS }).notNull(),
      orderId: text("order_id"),
      lineNo: integer("line_no"),
      settlementRef: text("settlement_ref"),
      postedAt: instant("posted_at").notNull(),
      commissionPaise: paise("commission_paise").notNull().default(0),
      fixedFeePaise: paise("fixed_fee_paise").notNull().default(0),
      shippingPaise: paise("shipping_paise").notNull().default(0),
      returnsPaise: paise("returns_paise").notNull().default(0),
      adDeductionPaise: paise("ad_deduction_paise").notNull().default(0),
      taxOnFeesPaise: paise("tax_on_fees_paise").notNull().default(0),
    },
    (t) => [
      foreignKey({
        name: "marketplace_fees_line_fk",
        columns: [t.orderId, t.lineNo],
        foreignColumns: [orderLines.orderId, orderLines.lineNo],
      }),
      check("marketplace_fees_channel", oneOf(t.channel, MARKETPLACE_CHANNELS)),
      check(
        "marketplace_fees_target",
        sql.raw(
          `("order_id" is not null and "line_no" is not null) or ("order_id" is null and "line_no" is null and "settlement_ref" is not null)`,
        ),
      ),
      check(
        "marketplace_fees_money",
        nonNegative(
          t.commissionPaise,
          t.fixedFeePaise,
          t.shippingPaise,
          t.returnsPaise,
          t.adDeductionPaise,
          t.taxOnFeesPaise,
        ),
      ),
      idBound("marketplace_fees", t.feeId),
      idBound("marketplace_fees", t.settlementRef),
      index("marketplace_fees_order").on(t.orderId, t.lineNo),
      index("marketplace_fees_posted_at").on(t.channel, t.postedAt),
    ],
  );

  const reportImports = clean.table(
    "report_imports",
    {
      importId: uuid("import_id").primaryKey().defaultRandom(),
      channel: text("channel", { enum: SALES_CHANNELS }).notNull(),
      reportType: text("report_type").notNull(),
      periodFrom: day("period_from").notNull(),
      periodTo: day("period_to").notNull(),
      state: text("state", { enum: REPORT_IMPORT_STATES }).notNull(),
      rowsRead: integer("rows_read").notNull(),
      rowsRejected: integer("rows_rejected").notNull(),
      rejections: jsonb("rejections").notNull().default([]),
      uploadedBy: text("uploaded_by").notNull(),
      uploadedAt: instant("uploaded_at").notNull().defaultNow(),
    },
    (t) => [
      check("report_imports_channel", oneOf(t.channel, SALES_CHANNELS)),
      check("report_imports_state", oneOf(t.state, REPORT_IMPORT_STATES)),
      check("report_imports_period", sql.raw(`"period_to" > "period_from"`)),
      check("report_imports_rows", sql.raw(`"rows_rejected" between 0 and "rows_read"`)),
      check(
        "report_imports_rejections",
        sql.raw(
          `jsonb_typeof("rejections") = 'array' and jsonb_array_length("rejections") <= ${LIMITS.reportRejectedRows} and not jsonb_path_exists("rejections", '$[*] ? (@.type() != "object" || !exists(@.row) || !exists(@.reason) || @.row.type() != "number" || @.reason.type() != "string" || !(@.reason like_regex "^.{0,${LIMITS.reportRejectReasonChars}}$" flag "s") || exists(@.keyvalue() ? (@.key != "row" && @.key != "reason")))')`,
        ),
      ),
      idBound("report_imports", t.reportType),
      idBound("report_imports", t.uploadedBy),
      uniqueIndex("report_imports_period_once")
        .on(t.channel, t.reportType, t.periodFrom, t.periodTo)
        .where(sql.raw(`"state" = 'imported'`)),
    ],
  );

  const searchTermDaily = clean.table(
    "search_term_daily",
    {
      platform: text("platform", { enum: WAREHOUSE_AD_PLATFORMS }).notNull(),
      campaignId: text("campaign_id").notNull(),
      searchTerm: text("search_term").notNull(),
      date: day("date").notNull(),
      spendPaise: paise("spend_paise").notNull(),
      impressions: bigint("impressions", { mode: "number" }).notNull(),
      clicks: bigint("clicks", { mode: "number" }).notNull(),
      platformOrders: doublePrecision("platform_orders").notNull(),
      platformRevenuePaise: paise("platform_revenue_paise").notNull(),
    },
    (t) => [
      primaryKey({ name: "search_term_daily_pk", columns: [t.platform, t.campaignId, t.searchTerm, t.date] }),
      check("search_term_daily_platform", oneOf(t.platform, WAREHOUSE_AD_PLATFORMS)),
      check(
        "search_term_daily_metrics",
        nonNegative(t.spendPaise, t.impressions, t.clicks, t.platformOrders, t.platformRevenuePaise),
      ),
      check("search_term_daily_orders_finite", sql.raw(`"platform_orders" < 'Infinity'::double precision`)),
      idBound("search_term_daily", t.campaignId),
      idBound("search_term_daily", t.searchTerm),
      index("search_term_daily_date").on(t.date),
    ],
  );

  const landingPageEventsDaily = clean.table(
    "landing_page_events_daily",
    {
      date: day("date").notNull(),
      landingPage: text("landing_page").notNull(),
      device: text("device", { enum: LANDING_DEVICES }).notNull(),
      event: text("event", { enum: LANDING_EVENTS }).notNull(),
      sessions: bigint("sessions", { mode: "number" }).notNull(),
    },
    (t) => [
      primaryKey({ name: "landing_page_events_daily_pk", columns: [t.date, t.landingPage, t.device, t.event] }),
      check("landing_page_events_daily_device", oneOf(t.device, LANDING_DEVICES)),
      check("landing_page_events_daily_event", oneOf(t.event, LANDING_EVENTS)),
      check("landing_page_events_daily_page_bytes", maxBytes(t.landingPage, LIMITS.landingPathBytes)),
      check("landing_page_events_daily_sessions", nonNegative(t.sessions)),
      index("landing_page_events_daily_page").on(t.landingPage, t.date),
    ],
  );

  const leads = clean.table(
    "leads",
    {
      recordSource: text("record_source", { enum: LEAD_RECORD_SOURCES }).notNull(),
      leadRef: text("lead_ref").notNull(),
      createdAt: instant("created_at").notNull(),
      stage: text("stage", { enum: LEAD_STAGES }).notNull(),
      qualified: boolean("qualified").notNull(),
      qualifiedAt: instant("qualified_at"),
      wonAt: instant("won_at"),
      valuePaise: paise("value_paise"),
      contactKey: text("contact_key"),
      sourceLabel: text("source_label"),
      utmSource: text("utm_source"),
      utmMedium: text("utm_medium"),
      utmCampaign: text("utm_campaign"),
      referrerDomain: text("referrer_domain"),
      campaignId: text("campaign_id"),
      campaignName: text("campaign_name"),
      updatedAt: instant("updated_at").notNull().defaultNow(),
    },
    (t) => [
      primaryKey({ name: "leads_pk", columns: [t.recordSource, t.leadRef] }),
      check("leads_record_source", oneOf(t.recordSource, LEAD_RECORD_SOURCES)),
      check("leads_stage", oneOf(t.stage, LEAD_STAGES)),
      check(
        "leads_qualified",
        sql.raw(
          `case when "stage" in ('new', 'contacted') then not "qualified" when "stage" = 'lost' then true else "qualified" end`,
        ),
      ),
      check("leads_qualified_at", sql.raw(`"qualified_at" is null or "qualified"`)),
      check("leads_won", sql.raw(`"stage" = 'won' or ("won_at" is null and "value_paise" is null)`)),
      check("leads_value", nonNegative(t.valuePaise)),
      check("leads_contact_key", matches(t.contactKey, CONTACT_KEY_PATTERN)),
      check("leads_no_email_ref", sql.raw(`position('@' in "lead_ref") = 0`)),
      ...[t.leadRef, t.sourceLabel, t.utmSource, t.utmMedium, t.utmCampaign, t.referrerDomain, t.campaignId].map(
        (column) => idBound("leads", column),
      ),
      check("leads_campaign_name_bytes", maxBytes(t.campaignName, LIMITS.externalTextBytes)),
      index("leads_created_at").on(t.createdAt),
    ],
  );

  const leadAttribution = clean.table(
    "lead_attribution",
    {
      recordSource: text("record_source", { enum: LEAD_RECORD_SOURCES }).notNull(),
      leadRef: text("lead_ref").notNull(),
      method: text("method", { enum: LEAD_MATCH_METHODS }).notNull(),
      channel: text("channel", { enum: CHANNELS }),
      platform: text("platform", { enum: PLATFORMS }),
      campaignId: text("campaign_id"),
      origin: text("origin", { enum: LEAD_ORIGINS }).notNull(),
    },
    (t) => [
      primaryKey({ name: "lead_attribution_pk", columns: [t.recordSource, t.leadRef] }),
      foreignKey({
        name: "lead_attribution_lead_fk",
        columns: [t.recordSource, t.leadRef],
        foreignColumns: [leads.recordSource, leads.leadRef],
      }).onDelete("cascade"),
      check("lead_attribution_method", oneOf(t.method, LEAD_MATCH_METHODS)),
      check("lead_attribution_channel", oneOf(t.channel, CHANNELS)),
      check("lead_attribution_platform", oneOf(t.platform, PLATFORMS)),
      check("lead_attribution_origin", oneOf(t.origin, LEAD_ORIGINS)),
      check(
        "lead_attribution_matched",
        sql.raw(
          `("method" = 'none') = ("channel" is null) and ("channel" is null) = ("platform" is null) and ("method" in ('none', 'source')) = ("campaign_id" is null)`,
        ),
      ),
    ],
  );

  const leadStageMap = clean.table(
    "lead_stage_map",
    {
      word: text("word").primaryKey(),
      stage: text("stage", { enum: LEAD_STAGES }).notNull(),
    },
    (t) => [
      check("lead_stage_map_stage", oneOf(t.stage, LEAD_STAGES)),
      check("lead_stage_map_word_length", sql.raw(`char_length("word") between 1 and ${LIMITS.leadStageWordChars}`)),
      check("lead_stage_map_word_bytes", maxBytes(t.word, LIMITS.leadStageWordBytes)),
    ],
  );

  const leadImports = clean.table(
    "lead_imports",
    {
      importId: uuid("import_id").primaryKey().defaultRandom(),
      state: text("state", { enum: REPORT_IMPORT_STATES }).notNull(),
      rowsRead: integer("rows_read").notNull(),
      rowsRejected: integer("rows_rejected").notNull(),
      leadsAdded: integer("leads_added").notNull(),
      leadsChanged: integer("leads_changed").notNull(),
      uploadedBy: text("uploaded_by").notNull(),
      uploadedAt: instant("uploaded_at").notNull().defaultNow(),
    },
    (t) => [
      check("lead_imports_state", oneOf(t.state, REPORT_IMPORT_STATES)),
      check(
        "lead_imports_rows",
        sql.raw(
          `"rows_rejected" between 0 and "rows_read" and "leads_added" >= 0 and "leads_changed" >= 0 and "leads_added" + "leads_changed" <= "rows_read"`,
        ),
      ),
      idBound("lead_imports", t.uploadedBy),
      index("lead_imports_uploaded_at").on(t.uploadedAt.desc()),
    ],
  );

  return {
    orders,
    orderLines,
    products,
    campaigns,
    adDaily,
    creatives,
    creativeAds,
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
    productChannelMap,
    listings,
    marketplaceFees,
    reportImports,
    searchTermDaily,
    landingPageEventsDaily,
    leads,
    leadAttribution,
    leadStageMap,
    leadImports,
  };
}

export type CleanTables = ReturnType<typeof cleanTables>;
