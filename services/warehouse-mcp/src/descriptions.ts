export const CONVENTIONS = [
  "Money columns end in _paise and are integers (100 paise = ₹1). Divide by 100 only when you present rupees.",
  "Timestamps (_at) are UTC; dates (date, week, first_seen) are already client-local days. Period functions take p_from inclusive and p_to exclusive in the client's time zone.",
  "contact_key and customer_key are SHA-256 hashes: count or join on them, never select them (they come back masked).",
  "Null means unknown (no source data), not zero. Keep it null; do not coalesce it to 0.",
  "Aggregate in SQL (sum, group by over the window) and return totals before daily rows; results stop at the row cap or the size cap.",
] as const;

export const DESCRIPTIONS: Readonly<Record<string, string>> = {
  orders:
    "One row per order and sales channel (shopify or a marketplace): totals, discounts, landing UTMs and hashed customer (Shopify only), state-level region (marketplaces), financial status.",
  order_lines: "Order line items: product, variant, quantity, price and refunds per line.",
  products: "Catalog: price, cost, stock and status per product.",
  campaigns:
    "Ad and messaging campaigns per platform (including amazon_ads and flipkart_ads) with status, daily budget and UTM campaign.",
  ad_daily:
    "Daily ad metrics per platform, campaign and ad: spend, impressions, clicks, platform-claimed orders and revenue, and leads the platform claims (platform_leads: Meta only; for Google, platform_orders holds every conversion action, which may include more than leads); product_id is the advertised product on marketplace ad platforms.",
  creatives:
    "Ad creatives with platform, format, channel, first seen date and the ad's own title and body (null when a dynamic ad mixes several texts).",
  creative_ads:
    "Which creative each ad shows now (platform, ad_id, creative_id); join to ad_daily on platform and ad_id. changed_on is the day a swap to this creative was seen: results on or before it belong to an earlier creative.",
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
  product_channel_map: "Client product to marketplace product id (ASIN, FSN, platform SKU) with match status.",
  listings:
    "Current marketplace listing per channel and product: price, MRP, stock, status, buy-box or availability flag, content and when it was observed.",
  marketplace_fees:
    "Marketplace fees per order line or settlement: commission, fixed fee, shipping, returns, ad deductions, taxes on fees.",
  report_imports:
    "Uploaded marketplace portal reports: channel, report type, period, rows read and rejected with reasons, uploader.",
  search_term_daily:
    "Daily search-term results per ad platform and campaign: spend, impressions, clicks, platform-claimed orders and revenue (marketplace figures are attributed by the marketplace).",
  landing_page_events_daily:
    "Daily GA4 sessions per landing page (path without query), device and event. event 'session' is every session; other events (view_item, add_to_cart, begin_checkout, purchase, form_start, generate_lead, click_to_call) count sessions that had the event at least once, so divide by 'session' and never add events together.",
  leads:
    "One row per lead in the client's own records (lead generation clients): created time, stage (new, contacted, qualified, opportunity, won, lost), whether it ever qualified, customer value, and the source fields it came with.",
  lead_attribution:
    "How each lead was matched: method (campaign_id, utm, campaign_name, source = ad platform known but not the campaign, none), channel, campaign and origin.",
  lead_stage_map: "The client's own stage words and the stage each one stands for.",
  lead_imports: "Lead file uploads: rows read and rejected, leads added and changed, uploader.",
  period_leads: "Leads created in the period with their current stage, value, channel, campaign and origin.",
  lead_ad_claims: "Per Meta and Google campaign for the period: spend, clicks and the leads the platform claims.",
  v_lead_channels:
    "Per channel, and per origin for leads with no channel (kind unmatched): spend, clicks, claimed leads, and for leads created in the period how many qualified, became customers and their value.",
  v_lead_campaigns:
    "Per campaign for the period: spend, claimed leads, recorded leads, qualified leads, customers, value and the cost of each.",
  v_lead_kpis:
    "Headline lead figures for the period: leads, qualified, customers, value, spend, costs over the leads of channels whose spend is known, and over-claimed leads (an estimate).",
  product_returns_90d: "Units sold, returned and return rate per product over the last 90 days.",
  v_segment_summary: "Segments with size, email and WhatsApp reachable counts, ad audience and flows.",
  period_orders: "Counted Shopify orders (not cancelled, refunded or voided) created in the period.",
  period_channel_orders:
    "Counted orders of every sales channel created in the period, with their channel, total and discount.",
  channel_lines:
    "Lines of counted orders of every sales channel created in the period: units net of returns and revenue after the order discount share.",
  product_returns: "Shopify units sold, returned and return rate per product up to p_until.",
  ad_channel: "Sales channel an ad platform's spend belongs to (meta and google: shopify).",
  channel_fees:
    "Marketplace fees for the period's orders and settlements posted in the period, excluding ad deductions (ad cost comes from ad_daily).",
  v_home_kpis_by_channel:
    "Per sales channel for the period: orders, revenue, marketplace fees and ad spend; the shopify row equals v_home_kpis.",
  v_product_margin_by_channel:
    "Per product and sales channel for the period: units, revenue, fees, ad spend and margin after fees and ads; shopify rows equal v_product_margin.",
  v_channel_mix:
    "Per sales channel for the period: orders, units, revenue and its share, fees, ad spend, margin after fees and ads, out-of-stock listings and last order day.",
  v_stock_cover:
    "Per channel and product: stock, units sold in the p_days before p_as_of, days of cover, and ad spend and whether ads ran on the last day (marketplace ads).",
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
