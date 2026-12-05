# 02 — Data model and pipelines

One Postgres 16 instance. Schemas:

| Schema | Holds | Written by |
| --- | --- | --- |
| `core` | Tool records: clients, users, connections, Actions, runs | console, worker, actions-mcp |
| `raw_<client>` | Platform data as ingested (Airbyte table shapes) | Airbyte (prod) / fixture loader (dev) |
| `c_<client>` | Clean, typed tables and views the UI and agents read | worker refresh + engine pulls |

`<client>` is the client slug (`[a-z0-9_]{2,32}`). Creating a client creates both schemas, the role `agent_ro_<client>` (USAGE + SELECT on `c_<client>` only) and default schedules.

## core

| Table | Key | Columns |
| --- | --- | --- |
| clients | id (slug) | name, currency (`INR`), timezone (`Asia/Kolkata`), active, created_at |
| users | id | email (unique), name, role (`admin`\|`marketer`), active |
| connections | id | client_id, kind (`shopify`\|`google_ads`\|`meta_ads`\|`ga4`\|`citeladder`\|`listmonk`\|`chatwoot`\|`twenty`\|`n8n`\|`postiz`\|`whatsapp`\|`amazon_sp`), external_ref (account/workspace/list id), method, scopes[], secret_ref, state (`healthy`\|`attention`\|`off`), last_sync_at, last_error |
| checks | id | client_id, check_key, enabled, schedule_cron, thresholds (jsonb), token_budget |
| agent_runs | id | client_id, check_key, started_at, finished_at, status (`running`\|`ok`\|`failed`\|`budget_stopped`), tokens_in, tokens_out, cost_usd_micros, actions_raised, error, transcript_ref |
| actions | id (uuid) | client_id, check_key, title, priority (`high`\|`medium`\|`low`), est_impact_paise_month (nullable), impact_kind (`revenue`\|`protects_spend`\|`eligibility`\|`visibility`\|`conversion`\|`measurement`), confidence, finding, evidence (jsonb), reasoning (jsonb array), proposal (jsonb), measurement (jsonb), fingerprint, status (`to_review`\|`approved`\|`executing`\|`measuring`\|`verified`\|`no_effect`\|`declined`\|`failed`), owner_id, created_at, updated_at |
| action_events | id | action_id, type (`created`\|`approved`\|`edited`\|`declined`\|`executed`\|`execution_failed`\|`measured`\|`note`), actor (user id or `system`), payload (jsonb), at |
| audit_log | id | actor, verb, target, payload, at |

Indexes: `actions(client_id, status, created_at desc)`, unique partial `actions(client_id, fingerprint) where status in ('to_review','approved','executing','measuring')`.

## c_<client> (clean)

| Table | Key | Columns | Source |
| --- | --- | --- | --- |
| orders | order_id | created_at, total_paise, discount_paise, discount_codes[], currency, landing_site, utm_source, utm_medium, utm_campaign, referrer_domain, customer_key (hash), financial_status, cancelled_at, channel (`shopify` default, or a marketplace), region_state | Shopify + marketplaces |
| order_lines | (order_id, line_no) | product_id, variant_id, qty, price_paise, refunded_qty | Shopify + marketplaces |
| products | product_id | title, handle, mrp_paise, cost_paise (nullable), stock, status, image_url, url | Shopify + cost sheet |
| product_returns_90d | product_id | units_sold, units_returned, return_rate | view |
| campaigns | (platform, campaign_id) | name, objective, status, daily_budget_paise, utm_campaign, coupon_code | Ads + engines |
| ad_daily | (platform, campaign_id, ad_id, date) | spend_paise, impressions, clicks, platform_orders, platform_revenue_paise, impression_share_lost_budget (Google, nullable) | Ads |
| creatives | (platform, creative_id) | name, format, channel, first_seen, asset_url | Ads + engines |
| creative_daily | (platform, creative_id, date) | spend_paise, impressions, clicks, ctr | Ads + engines |
| order_attribution | order_id | channel, platform, campaign_id, method (`coupon`\|`utm`\|`none`), landing_source (`direct`\|`organic`\|`referral`\|`ai_assistant`\|`email`\|`whatsapp`\|`social`) | match job |
| contacts | contact_key (hash) | email_opt_in, wa_opt_in, consent_at, consent_source, orders_count, spent_paise, last_order_at, city, segments[] | Twenty sync + Shopify |
| segments | segment_id | name, rule (jsonb), size, email_reachable, wa_reachable, ad_audience_ref, flows[] | Twenty |
| messaging_daily | (channel, campaign_ref, date) | sent, delivered, opened, clicked, orders, revenue_paise, cost_paise | Listmonk, Chatwoot |
| flow_steps_daily | (flow_ref, step_ref, date) | entered, completed, orders, revenue_paise | n8n executions + attribution |
| social_posts | post_id | channel, scheduled_at, published_at, reach, clicks | Postiz |
| feed_issues | (source, item_ref, issue) | detail, first_seen, last_seen | feed audit job |
| visibility_weekly | (topic, week) | mention_rate, owned_citation_rate, top_competitor, competitor_rate | CiteLadder |
| ai_referrals_daily | (source_domain, date) | sessions, orders | GA4 |

Views used by the UI: `v_home_kpis(period)`, `v_channel_summary(period)`, `v_revenue_truth(period)`, `v_product_margin(period)`, `v_creative_health(window)`, `v_segment_summary`. Keep their SQL in `packages/db/views/*.sql`, versioned and applied by migrations.

### Clean schema mechanics

Clean tables are Drizzle definitions in `packages/db/src/clean-schema.ts`, generated as `c_template` DDL into `packages/db/clean/migrations` and applied per client by `applyCleanSchema` (ledger `core.clean_migrations`), from `createClient` and `pnpm db:migrate`. Period views are SQL functions taking client-local dates with an exclusive end and the time zone, e.g. `select * from c_demo_home_textiles.v_revenue_truth('2026-11-01', '2026-12-01', 'Asia/Kolkata')`; `v_creative_health(p_to, p_weeks)` returns weekly CTRs; `product_returns_90d` and `v_segment_summary` are plain views.

### Raw ingestion

`packages/ingest` writes `raw_<client>.<source>_raw__stream_<stream>` tables with Airbyte's raw columns (record in `_airbyte_data`), through one `Ingestor` (`ingest({ clientId, target: 'shopify' | 'ads' })`) chosen by `INGEST_MODE` (`fixture` | `airbyte`).

### Worker jobs

`services/worker` runs the schedules below per client (queues `ingest` and `pipeline`, `GET /health` on `HEALTH_PORT`); `refresh` fills the clean tables from the raw streams, `match_orders` writes `order_attribution` with the rules below, `pull_engines` pulls the engines through their adapters. `ad_daily` has a nullable `reach` (Meta).

### Skills, competitor ads and ad drafts (core)

`core.skills` (skill_key, title, description, inputs_schema, enabled, token_budget, version) mirrors the installed skill folders. `core.skill_runs` (id, client_id, skill_key, inputs, started_by, status `queued`|`running`|`ok`|`failed`|`budget_stopped`, started_at, finished_at, tokens_in, tokens_out, cost_usd_micros, report jsonb, report_md, error); `clients.skill_daily_cap_paise` (default ₹1,500). `actions.skill_run_id` (nullable, composite FK with `client_id`) says a skill raised the Action.

`core.competitors`, `core.competitor_ads` and `core.competitor_ad_checks` (migration 0005; columns: competitor name, Facebook page, Instagram handle, website; ad source `manual`|`meta_api`|`provider`, external ref, platform, format, start date, last seen active, status `running`|`stopped`|`unknown`, copy, asset ref, landing URL, tags jsonb) hold competitor ads per client; sources in `@citeladder/adapters/competitor-ads`, private assets in `@citeladder/adapters/asset-store`; `pnpm db:seed` gives the demo client 4 competitors and 40 captured ads.

Ad drafts (migration 0008, all in `core`, scoped by `client_id` with composite FKs). `ad_drafts` (id, client_id, brief_action_id → `actions(client_id, id)` nullable, brief jsonb `{text, product_id}`, campaign_ref and ad_set_ref `meta:<id>`, placement `automatic`|`feeds`|`stories_reels`, status `draft`|`in_review`|`launched`|`declined`, copy_state `none`|`writing`|`ready`|`failed`, copy_variants jsonb `{primary_text[], headline[], description[]}` of `{text, note}` (3 to 5 each, `copyVariantsSchema`), copy_error, created_by, created_at, updated_at). `ad_assets` (id, client_id, draft_id, kind `image`|`video`, storage_ref unique asset key `ad-assets/<client>/<id>.<ext>`, origin `upload`|`generated`, generator_kind `mcp`|`api` and model, prompt, cost_paise for generated only, created_by, accepted_by/accepted_at (uploads accepted at insert; generated need a person), discarded_at). `ad_draft_items` (id, draft_id, client_id, asset_id → an accepted asset of the same client, primary_text, headline, description, url with UTM applied, utm, score 0–100 or null, score_basis jsonb `PreScore` (`scored` with ads and months, or `not_enough_history` with ads; score is null exactly then), critique, ad_status `paused`|`active` (default paused), platform_ad_id for the launcher). `media_generator` is one install-level row (id 1): kind `none`|`mcp`|`api`, endpoint, tool (mcp), model, secret_ref (`MEDIA_GENERATOR_*TOKEN|API_KEY`, sealed in `core.secrets`), monthly_count_cap, monthly_paise_cap, cost_per_generation_paise, enabled; no row or `enabled = false` reads as `none`. Functions in `@citeladder/db` `ad-drafts.ts`.

Migration 0009 adds `ad_drafts.launch_action_id` (composite FK to `actions(client_id, id)`; a CHECK requires it once the draft leaves `draft`). "Send for approval" (`submitAdDraft`, `POST /api/c/:client/ad-drafts/:id/submit`) creates one `to_review` Action with proposal `launch_ads` (`draft_id`, `campaign`, `ad_set`, `items` 1–50 item ids), fingerprint `launch_ads:<draft id>`, the brief Action's check (else `creative_fatigue`) and measurement `matched_rev_by_campaign` on the draft's campaign over `LIMITS.adLaunchMeasureDays` (14), and moves the draft to `in_review`; drafts with a video or an unaccepted visual are refused. While launching, each ad's `platform_ad_id` and `ad_status` are written as Meta confirms them; the draft becomes `launched` when every ad is live, goes back to `draft` when the launch stops or fails, and becomes `declined` when the Action is declined.

### Connection checks, visibility, flow attribution, segments

`check_connections` (queue `connections`, hourly :35, and once right after a connection is saved in the Console) writes each connection's `state`, `last_error` and, on a healthy check, `last_sync_at` (the check time, or for freshness checks the start of the newest data day). Listmonk, Chatwoot, Twenty, n8n, Postiz and CiteLadder use their adapter health check; Meta Ads uses its adapter when the worker holds the client's Meta token, else warehouse freshness; Shopify, Google Ads, GA4 and WhatsApp use warehouse freshness (newest `orders`, `ad_daily`, `ai_referrals_daily` or `messaging_daily` row within `LIMITS.connectionFreshDays` (3) or, for WhatsApp, `connectionMessagingFreshDays` (14)). Healthy → `healthy`; a failed check or stale data → `attention`; missing settings → `off` with the variables to set. `pull_citeladder` reads the latest CiteLadder run and the three weeks before it (`LIMITS.visibilityWeeks`) for each `citeladder` connection (the external ref is the project id) and upserts `visibility_weekly`; Home's AI answers row shows the mean topic mention rate of the latest week that starts in the period (or the 6 days before it).

`attribute_flows` (after each `refresh` and `pull_engines`) rewrites `flow_steps_daily.orders` and `revenue_paise` for the last `LIMITS.flowAttributionLookbackDays` (30) days. A counted order (not cancelled, refunded or voided) belongs to a flow when it used the flow's `offer_code` or its `utm_campaign` equals the flow ref or template (case-insensitive), and a send step of that flow went out within `LIMITS.flowAttributionDays` (7) days on or before the order's local day. A code match is credited to the send step that carries the code; a UTM match to the send step named by the landing link's `utm_content` (the node name in `snake_case`, any case), otherwise to the latest send step that went out (send steps per template: `FLOW_SEND_STEPS` in `@citeladder/adapters/n8n`). A code match beats a UTM naming the flow ref, which beats a UTM naming the template, then the latest send, then the flow ref. One order counts per contact (`customer_key`) per credited send day; orders without a key each count. Credit lands on the order's local day. `update_segments` (hourly :45, after each `refresh` and `pull_engines`, and for one segment right after the Console saves its rule) evaluates segment rules whose fields the warehouse holds (`emailOptIn`, `whatsappOptIn`, `city`, `ordersCount`, `spentPaise`, `lastOrderAt`, `consentAt`, `consentSource`) over `contacts` in keyset batches of `LIMITS.segmentMembershipBatch`, replaces those segment ids in `contacts.segments` (engine-only segment ids stay) and writes `segments.size`, `email_reachable`, `wa_reachable`; rules on other fields stay engine-owned. `pull_competitor_ads` (daily 03:30) pulls each competitor's ads with a Facebook page id from every enabled pull source (Meta Ad Library when `META_AD_LIBRARY_TOKEN` is set) for the last `LIMITS.competitorPullDays` (90) days through `savePulledCompetitorAds`, at most `LIMITS.competitorPullRows` competitors per client.

As built (MP-1, marketplace channels): clean migration 0005. `orders.channel` is one of `shopify` (default, so existing rows stay Shopify), `amazon`, `flipkart`, `blinkit`, `zepto`, `instamart`, `myntra`, `nykaa`; marketplace orders carry no buyer data (a CHECK refuses `customer_key`, `landing_site` and `referrer_domain` off Shopify) and keep `region_state` (state level). New tables: `product_channel_map` (channel, channel_product_id → product_id; match_status `confirmed`|`suggested`|`unmatched`, product_id null exactly when unmatched), `listings` (one current row per channel and product: channel_product_id, price_paise, mrp_paise, stock, status `active`|`inactive`|`suppressed`|`out_of_stock`, available (buy box or availability), title, bullet_points[], image_count, observed_at), `marketplace_fees` (fee_id; per order line (order_id, line_no → order_lines) or per settlement (settlement_ref); posted_at, commission, fixed fee, shipping, returns, ad deductions, taxes on fees in paise), `report_imports` (channel, report_type, period_from, period_to exclusive, state `imported`|`rejected`, rows_read, rows_rejected, rejections jsonb array of at most `LIMITS.reportRejectedRows`, uploaded_by; one `imported` row per channel, type and period) and `search_term_daily` (platform, campaign_id, search_term, date: spend, impressions, clicks, platform orders and revenue). `ad_daily` and `search_term_daily` accept `amazon_ads` and `flipkart_ads` next to `meta` and `google`, `campaigns` accepts them too, and `ad_daily.product_id` names the advertised product on marketplace platforms only. Shopify views stay Shopify: `period_orders` and `product_returns` read `channel = 'shopify'`, and `v_home_kpis`, `v_revenue_truth`, `v_product_margin`, `v_campaign_summary` and `campaign_calendar` read `meta`/`google` ads and campaigns only. Channel views: `period_channel_orders`, `channel_fees` (line fees of orders created in the period, cancelled and refunded ones included, plus settlement fees posted in it, excluding ad deductions because ad cost comes from `ad_daily`), `v_home_kpis_by_channel(period)` (orders, revenue, fees, ad spend per channel; the `shopify` row equals `v_home_kpis`), `v_product_margin_by_channel(period)` (`shopify` rows are `v_product_margin`; marketplace margin = revenue (after the order discount share) − cost × units − fees − product ad spend (spend without a product counts only in `v_channel_mix`), null when the product is not in `products` or has no cost, when a counted line has no fee row or, on Amazon and Flipkart, when the channel has no ad data), `v_channel_mix(period)` (orders, units, revenue and share, fees, ad spend, margin after fees and all channel ad spend, out-of-stock listings, last order day) and `v_stock_cover(p_as_of, p_days, tz)` (stock from `products` for Shopify and `listings` for marketplaces, units sold in the `p_days` (`LIMITS.stockCoverDays`) before `p_as_of`, days of cover, and marketplace ad spend and whether ads ran on the last day, null when the channel has no ad data in the window). The worker's match, flow attribution and Shopify freshness read Shopify orders only.

As built (MP-2, Amazon ingestion): `ingest_amazon_sp` skips `Pending` orders (no price yet); `Canceled` orders are stored `voided` with `cancelled_at` = last update. Order lines are numbered by `OrderItemId` order, carry the unit price (item price less promotion, divided by quantity) and the `confirmed` product of the ASIN, or the ASIN itself when the ASIN is not confirmed (a `suggested` match is not used until confirmed). Fees: shipment fee components split by type (`tax`/`GST` → tax on fees, `commission` → commission, FBA/shipping/weight/pick → shipping, the rest → fixed), refund adjustments net into `returns_paise` (a net credit is 0), service fees and product-ads deductions are settlement rows (`settlement_ref` = financial event group id); a fee whose order is not in the warehouse becomes a settlement row until its order arrives (same `fee_id`). Listings are written only for confirmed ASINs: stock = FBA fulfillable + merchant quantity (null when neither is reported), status `out_of_stock` at stock 0, `active` when buyable, `suppressed` with error issues, else `inactive`; images counted from the catalog item; a listing without a B2C offer is stored `inactive` at its list price, and Amazon listings not returned by a run are set `inactive`. Fee ids are stable (`amzn:<order>:<item or adjustment>:<ship|refund>:<posted>`, service fees by a content hash, ads by invoice) and rows sharing an id are summed; a fee already linked to a line keeps its link without refetching order items. Only `ShippingAddress.StateOrRegion` is parsed from orders; buyer fields are never read and restricted data tokens are never requested.

## Ingestion schedules (worker, Asia/Kolkata)

| Job | Schedule | Lookback | Notes |
| --- | --- | --- | --- |
| `ingest_shopify` | hourly :05 | 3 days | Prod: trigger Airbyte sync via its API, then refresh. Dev: fixture loader |
| `ingest_ads` | daily 04:00 | Google 30 d, Meta 28 d | Platforms restate conversions |
| `pull_engines` | hourly :20 | 2 days | Listmonk, Chatwoot, Twenty, n8n, Postiz via adapters |
| `pull_citeladder` | Mon 05:00 | latest run + 3 weeks | Topic rates from the CiteLadder visibility API (`CITELADDER_API_BASE`, mock in dev) → `visibility_weekly` |
| `check_connections` | hourly :35, and on save | — | Adapter health or warehouse freshness → `connections.state`, `last_error`, `last_sync_at` |
| `ingest_amazon_sp` | hourly :10 | orders 3 days (last updated), settlements 30 days (group start) | Each `amazon_sp` connection (external ref = seller id) through `@citeladder/adapters/amazon-sp` → `orders` (`channel = 'amazon'`), `order_lines`, `marketplace_fees`, `listings`, new ASINs into `product_channel_map` as `unmatched` |
| `pull_competitor_ads` | daily 03:30 | 90 days | Meta Ad Library (when `META_AD_LIBRARY_TOKEN` is set) → `competitor_ads`, `competitor_ad_checks` |
| `update_segments` | hourly :45, after refresh and `pull_engines`, on rule save | — | Warehouse-field segment rules → `contacts.segments`, `segments` counts |
| `attribute_flows` | after refresh and `pull_engines` | 30 days | Offer code or UTM within 7 days of a send → `flow_steps_daily.orders`, `revenue_paise` |
| `refresh` | after each ingest | — | Rebuild clean tables/views for the client |
| `match_orders` | after refresh | 7 days | Rules below |
| `audit_feed` | Wed 05:30 | — | Deterministic part of the feed check (price mismatch, missing fields, missing UTM) |

## Order matching (deterministic, no AI)

1. A discount code mapped to a campaign (`campaigns.coupon_code`) wins.
2. Else landing `utm_campaign` (case-insensitive) maps to `campaigns.utm_campaign`.
3. Else `method = none`, `landing_source` from UTM medium / referrer: AI assistant domains list in `packages/core/ai-domains.ts` (chatgpt.com, perplexity.ai, gemini.google.com, copilot.microsoft.com, claude.ai).
4. Platform claims are aggregates: compare per campaign per day `ad_daily.platform_orders` with matched orders. Over-claimed orders (the screens' over-claim figures) are an **estimate** of platform claims with no paid order behind them, not proof that two platforms claimed the same order: sum of all platform claims minus the Shopify orders that landed from any paid platform (matched by coupon/UTM or landing on a paid UTM medium) for the same days, floored at 0; label it "Over-claimed (estimate)" in the UI, with a hint explaining the basis.

Unit tests must cover each rule, refunds/cancellations (excluded), and multi-code orders (first mapped code wins).
