export const CONVENTIONS = [
  "Money columns end in _paise and are integers (100 paise = ₹1). Divide by 100 only when you present rupees.",
  "Timestamps (_at) are UTC; dates (date, week, first_seen) are already client-local days. Period functions take p_from inclusive and p_to exclusive in the client's time zone.",
  "contact_key and customer_key are SHA-256 hashes: count or join on them, never select them (they come back masked).",
  "Null means unknown (no source data), not zero. Keep it null; do not coalesce it to 0.",
  "Aggregate in SQL (sum, group by over the window) and return totals before daily rows; results stop at the row cap.",
] as const;

export const DESCRIPTIONS: Readonly<Record<string, string>> = {
  orders: "One row per Shopify order: totals, discounts, landing UTMs, hashed customer, financial status.",
  order_lines: "Order line items: product, variant, quantity, price and refunds per line.",
  products: "Catalog: price, cost, stock and status per product.",
  campaigns: "Ad and messaging campaigns per platform with status, daily budget and UTM campaign.",
  ad_daily:
    "Daily ad metrics per platform, campaign and ad: spend, impressions, clicks, platform-claimed orders and revenue.",
  creatives: "Ad creatives with platform, format, channel and first seen date.",
  creative_daily: "Daily spend, impressions and clicks per creative.",
  order_attribution: "How each order was matched to a channel and campaign (method, landing source).",
  contacts: "One row per hashed contact: opt-ins, consent, orders, spend, last order, city, segments.",
  segments: "Saved segments with size, reachable counts and attached flows.",
  messaging_daily:
    "Daily email and WhatsApp campaign results: sent, delivered, opened, clicked, orders, revenue, cost.",
  flow_steps_daily: "Daily automation flow step results: entered, completed, orders, revenue.",
  flows: "Automation flows in n8n: name, template, on/off and editable params (wait seconds, offer code, discount).",
  social_posts: "Organic social posts with schedule, publish time, reach and clicks.",
  feed_issues: "Open product feed and listing issues by source and item.",
  visibility_weekly: "Weekly AI-answer and search visibility per topic, with the top competitor.",
  ai_referrals_daily: "Daily sessions and orders referred by AI assistants per source domain.",
  product_returns_90d: "Units sold, returned and return rate per product over the last 90 days.",
  v_segment_summary: "Segments with size, email and WhatsApp reachable counts, ad audience and flows.",
  period_orders: "Counted orders (not cancelled, refunded or voided) created in the period.",
  product_returns: "Units sold, returned and return rate per product up to p_until.",
  v_home_kpis:
    "Headline KPIs for the period: orders, revenue, matched orders and revenue, ad and message spend, return on spend, new contacts.",
  v_channel_summary:
    "Spend (ads and WhatsApp fees; null for email and social), impressions, reach (Meta daily reach summed, social post reach), sends, clicks, orders, revenue and platform claims per channel for the period.",
  v_revenue_truth:
    "Shopify, matched and platform-claimed orders and revenue for the period, with over-claimed orders and unmatched orders by source.",
  v_product_margin:
    "Per product for the period: MRP, cost, stock, units, revenue, allocated ad spend, margin and return rate.",
  v_creative_health:
    "Per creative: spend, impressions, clicks and the weekly CTR array for the p_weeks weeks up to p_to.",
  competitor_ads:
    "Competitors' ads the team captured: competitor, platform, format, status, start, first seen and last seen active dates (client-local), days running, angle tags, offer, product category, hook, copy and the last check day.",
};
