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
| connections | id | client_id, kind (`shopify`\|`google_ads`\|`meta_ads`\|`ga4`\|`citeladder`\|`listmonk`\|`chatwoot`\|`twenty`\|`n8n`\|`postiz`\|`whatsapp`), external_ref (account/workspace/list id), method, scopes[], secret_ref, state (`healthy`\|`attention`\|`off`), last_sync_at, last_error |
| checks | id | client_id, check_key, enabled, schedule_cron, thresholds (jsonb), token_budget |
| agent_runs | id | client_id, check_key, started_at, finished_at, status (`running`\|`ok`\|`failed`\|`budget_stopped`), tokens_in, tokens_out, cost_usd_micros, actions_raised, error, transcript_ref |
| actions | id (uuid) | client_id, check_key, title, priority (`high`\|`medium`\|`low`), est_impact_paise_month (nullable), impact_kind (`revenue`\|`protects_spend`\|`eligibility`\|`visibility`\|`conversion`\|`measurement`), confidence, finding, evidence (jsonb), reasoning (jsonb array), proposal (jsonb), measurement (jsonb), fingerprint, status (`to_review`\|`approved`\|`executing`\|`measuring`\|`verified`\|`no_effect`\|`declined`\|`failed`), owner_id, created_at, updated_at |
| action_events | id | action_id, type (`created`\|`approved`\|`edited`\|`declined`\|`executed`\|`execution_failed`\|`measured`\|`note`), actor (user id or `system`), payload (jsonb), at |
| audit_log | id | actor, verb, target, payload, at |

Indexes: `actions(client_id, status, created_at desc)`, unique partial `actions(client_id, fingerprint) where status in ('to_review','approved','executing','measuring')`.

## c_<client> (clean)

| Table | Key | Columns | Source |
| --- | --- | --- | --- |
| orders | order_id | created_at, total_paise, discount_paise, discount_codes[], currency, landing_site, utm_source, utm_medium, utm_campaign, referrer_domain, customer_key (hash), financial_status, cancelled_at | Shopify |
| order_lines | (order_id, line_no) | product_id, variant_id, qty, price_paise, refunded_qty | Shopify |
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

As built (PR-05): clean tables are Drizzle definitions in `packages/db/src/clean-schema.ts`, generated as `c_template` DDL into `packages/db/clean/migrations` and applied per client by `applyCleanSchema` (ledger `core.clean_migrations`), from `createClient` and `pnpm db:migrate`. Period views are SQL functions taking client-local dates with an exclusive end and the time zone, e.g. `select * from c_demo_home_textiles.v_revenue_truth('2026-11-01', '2026-12-01', 'Asia/Kolkata')`; `v_creative_health(p_to, p_weeks)` returns weekly CTRs; `product_returns_90d` and `v_segment_summary` are plain views. Rules are in `docs/decisions.md`.

As built (PR-06): `packages/ingest` writes `raw_<client>.<source>_raw__stream_<stream>` tables with Airbyte's raw columns (record in `_airbyte_data`), through one `Ingestor` (`ingest({ clientId, target: 'shopify' | 'ads' })`) chosen by `INGEST_MODE` (`fixture` | `airbyte`). Streams and rules are in `docs/decisions.md`.

As built (PR-06b): `services/worker` runs the schedules below per client (queues `ingest` and `pipeline`, `GET /health` on `HEALTH_PORT`); `refresh` fills the clean tables from the raw streams, `match_orders` writes `order_attribution` with the rules below, `pull_engines` loads demo engine data until the adapters land. `ad_daily` has a nullable `reach` (Meta). Details in `docs/decisions.md`.

As built (PR-31): `core.competitors`, `core.competitor_ads` and `core.competitor_ad_checks` (migration 0005) hold competitor ads per client; sources in `@citeladder/adapters/competitor-ads`, private assets in `@citeladder/adapters/asset-store`; `pnpm db:seed` gives the demo client 4 competitors and 40 captured ads. Rules in `docs/decisions.md`.

## Ingestion schedules (worker, Asia/Kolkata)

| Job | Schedule | Lookback | Notes |
| --- | --- | --- | --- |
| `ingest_shopify` | hourly :05 | 3 days | Prod: trigger Airbyte sync via its API, then refresh. Dev: fixture loader |
| `ingest_ads` | daily 04:00 | Google 30 d, Meta 28 d | Platforms restate conversions |
| `pull_engines` | hourly :20 | 2 days | Listmonk, Chatwoot, Twenty, n8n, Postiz via adapters |
| `pull_citeladder` | Mon 05:00 | latest run | Topic rates via CiteLadder MCP |
| `refresh` | after each ingest | — | Rebuild clean tables/views for the client |
| `match_orders` | after refresh | 7 days | Rules below |
| `audit_feed` | Wed 05:30 | — | Deterministic part of the feed check (price mismatch, missing fields, missing UTM) |

## Order matching (deterministic, no AI)

1. A discount code mapped to a campaign (`campaigns.coupon_code`) wins.
2. Else landing `utm_campaign` (case-insensitive) maps to `campaigns.utm_campaign`.
3. Else `method = none`, `landing_source` from UTM medium / referrer: AI assistant domains list in `packages/core/ai-domains.ts` (chatgpt.com, perplexity.ai, gemini.google.com, copilot.microsoft.com, claude.ai).
4. Platform claims are aggregates: compare per campaign per day `ad_daily.platform_orders` with matched orders. Over-claimed orders (shown where the mockups say "Double-claimed") are an **estimate** of platform claims with no paid order behind them, not proof that two platforms claimed the same order: sum of all platform claims minus the Shopify orders that landed from any paid platform (matched by coupon/UTM or landing on a paid UTM medium) for the same days, floored at 0; label it "Over-claimed (estimate)" in the UI, with a hint explaining the basis.

Unit tests must cover each rule, refunds/cancellations (excluded), and multi-code orders (first mapped code wins).
