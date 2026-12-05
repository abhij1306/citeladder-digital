# 06 — Mocks and fixtures

The product must run end to end with **no real accounts**. Real platforms are connected after handover by changing env vars and connection records only.

## Mock server (`mocks/server`, Hono, port 4010)

One service, path-prefixed per platform, stateful in memory with a reset endpoint. Implement the subset of each real API that the adapters, ingestion and MCP tools call, matching real request/response shapes (read the real docs; copy field names exactly).

| Prefix | Imitates | Must support |
| --- | --- | --- |
| `/shopify/admin/api/<ver>` | Shopify Admin REST/GraphQL | orders, products, inventory, customers, webhooks registration; emits checkout/order webhooks to n8n on demand |
| `/google-ads` | Google Ads API reports | campaign/ad metrics by day, impression share lost to budget, search terms |
| `/meta/v<ver>` | Meta Marketing API | insights by day, campaigns, ad sets, ads, creatives; budget update, pause; custom audiences |
| `/whatsapp` | WhatsApp Cloud API | template list/status, message send (records sends), delivery webhooks |
| `/citeladder` | CiteLadder MCP data | topic visibility, sources, objections |
| `/ga4` | GA4 Data API | sessions by source/landing page |
| `/mcp/google-ads`, `/mcp/meta-ads`, `/mcp/ga4`, `/mcp/citeladder` | Official MCP servers | Streamable HTTP MCP endpoints exposing read tools with the same names the agents use, backed by the same fixtures |
| `/_admin/reset`, `/_admin/scenario/:name` | — | Reset state; load a scenario |

Writes to mocks (budget changes, pauses, sends) are recorded and queryable at `/_admin/log` so tests can assert execution happened.

### What is implemented

Data lives in one typed dataset (`mocks/server/src/dataset.ts`, zod-parsed; money in paise, dates ISO) and each route renders the platform's real response shape from it. The seed fixture is `mocks/fixtures/seed.json`; the demo generator plugs in as another dataset: `createStore({ datasets, scenarios, scenario })`, or `MOCKS_SCENARIO` for the server.

| Path | Real API | Notes |
| --- | --- | --- |
| `/shopify/admin/api/:version/{orders,orders/count,products,customers,inventory_levels,webhooks}.json`, `DELETE …/webhooks/:id.json` | Shopify Admin REST 2026-10 | `X-Shopify-Access-Token`; `status`, `created_at_min/max`, `updated_at_min`, `since_id`, `ids`, `limit` (≤ 250); `Link` header with opaque `page_info` |
| `POST /google-ads/:version/customers/:customerId/googleAds:{search,searchStream}` | Google Ads API v26 (GAQL) | Bearer + `developer-token`; `FROM campaign`, `ad_group_ad`, `search_term_view`; `WHERE` (`=`, `!=`, `<`, `>`, `<=`, `>=`, `IN`, `AND`), `ORDER BY`, `LIMIT`; `segments.date` splits by day, otherwise metrics aggregate; camelCase results, int64 as strings, `cost_micros`; errors as `GoogleAdsFailure`. Read-only |
| `GET /meta/:version/act_:id/{campaigns,adsets,ads,adcreatives,customaudiences,insights}`, `GET /meta/:version/:id` | Meta Graph / Marketing API v27.0 | Bearer or `access_token` query parameter; `fields`, `limit` (1–500), cursor paging (`after`); insights `level` (account/campaign/adset/ad), `time_increment=1`, `time_range`, `date_preset` (days in the account time zone); spend in rupee strings, `actions`/`action_values` for `purchase` |
| `POST /meta/:version/:id` (`daily_budget`, `status`, `name`), `POST /meta/:version/act_:id/customaudiences`, `POST /meta/:version/:audienceId/users` | Meta Marketing API v27.0 | Budget change (campaigns and ad sets; empty updates and ad budgets answer 400), pause, audience create and hashed-user upload (SHA-256 hex only; others counted in `num_invalid_entries`); every write is in `/_admin/log` |
| `POST /meta/:version/act_:id/{adimages,adcreatives,ads}`, `GET /meta/:version/:adsetId/ads` | Meta Marketing API v27.0 | Ad creation: `adimages` takes base64 `bytes` and answers `images.bytes.hash` (MD5 of the bytes); `adcreatives` needs an uploaded `image_hash` and an http(s) `link`; `ads` needs an existing ad set and creative (`status` `PAUSED` or `ACTIVE`); every write is in `/_admin/log` |
| `GET /meta/:version/ads_archive` | Meta Ad Library API (Graph v27.0) | Bearer or `access_token`; `ad_reached_countries` (required, JSON array, `ALL` allowed), `ad_type`, `ad_active_status`, `ad_delivery_date_min/max`, `search_page_ids`, `search_terms`, `media_type`, `fields`, cursor paging; ArchivedAd fields (`ad_delivery_start_time`, `ad_creative_bodies`, `publisher_platforms`, `ad_snapshot_url`, `eu_total_reach`, ...) from the dataset's `metaAdLibrary` (seed only) |
| `GET /whatsapp/:version/:wabaId/message_templates`, `POST /whatsapp/:version/:phoneNumberId/messages` | WhatsApp Cloud API v27.0 | Bearer; templates with `status`/`name` filters and Graph paging; sends accept `template` (approved, matching language) or `text`, return a `wamid`, and are recorded in `/_admin/log` |
| `POST /_admin/emit/whatsapp` `{ message_id, status, callback_url }` | WhatsApp status webhooks | Posts a `messages` change with `statuses[]` (`sent`, `delivered`, `read`, `failed`) for a sent message to `callback_url` |
| `/ga4/:version/properties/:id:runReport` | GA4 Data API v1beta | Bearer; one date range (`YYYY-MM-DD`, `today`, `yesterday`, `NdaysAgo`); dimensions `date`, `sessionSource`, `sessionMedium`, `sessionSourceMedium`, `landingPage`; metrics `sessions`, `ecommercePurchases` |
| `/citeladder/v1/projects/:projectId/{visibility,sources,objections}` | CiteLadder (no public REST; shape mirrors `visibility_weekly`) | Bearer; `week=YYYY-MM-DD` (latest run by default), `sources?topic=` |
| `/mcp/google-ads`, `/mcp/meta-ads`, `/mcp/ga4`, `/mcp/citeladder` | Official MCP servers (Streamable HTTP) | Any bearer; stateless MCP SDK v2; read-only tools over the current scenario: `google_ads.campaign_performance`, `google_ads.impression_share`, `google_ads.search_terms`, `meta_ads.campaign_insights`, `meta_ads.creative_insights`, `ga4.sessions_by_source`, `ga4.landing_pages` (all take `start_date`, `end_date`), `citeladder.visibility`, `citeladder.sources`, `citeladder.objections` (latest run unless `week`); every list takes `limit` (at most `LIMITS.toolRows`) and returns `total_rows`/`truncated`; GA4 sources come back as separate `source` and `medium` |
| `POST /google/oauth2/token` | Google OAuth 2.0 token endpoint | `grant_type=refresh_token` with client id, secret and refresh token (form or JSON); answers a mock access token for 3599 s. The platform MCP gateway refreshes Google Ads and GA4 tokens here in dev |
| `/_admin/reset`, `/_admin/log?prefix=`, `GET /_admin/scenario`, `POST /_admin/scenario/:name` | — | Scenarios: `default`, `empty`, `throttled` (each of the six platform prefixes answers 429 once, in that platform's error shape), `demo` (the generated `demo_home_textiles` data; the dev compose default) |
| `GET /chatwoot/api/v1/accounts/:id/contacts/search`, `POST …/contacts`, `POST …/conversations`; `POST /listmonk/api/tx` | Chatwoot API v1, Listmonk transactional API | For n8n flow e2e only (the adapters test against the real engines): `api_access_token` / `token user:pass`; contacts by phone (duplicates answer 422); conversations need an approved WhatsApp template from the dataset; conversations and transactional mails are recorded in `/_admin/log` |
| `POST /_admin/emit/shopify` `{ topic, order_id }` | Shopify webhooks | Posts the order or checkout payload to every registered webhook for the topic, signed with `X-Shopify-Hmac-Sha256` (`MOCKS_SHOPIFY_WEBHOOK_SECRET`) |

## Demo client and data generator

`mocks/fixtures/generate.ts` builds deterministic data (seeded RNG) for client **`demo_home_textiles`**: an Indian D2C home-textiles brand (bed cover sets, cushion covers, AC blankets, baby gift sets). Use the numbers in `docs/design/mockups/` as the November 2026 targets so every screen matches the mockup:

- Shopify: 402 orders / ₹9.6L in Nov 2026; 214 matched (₹4.8L); 13 months of history for trends.
- Meta: claims 168 orders (₹2.9L), 96 matched; Google: claims 82 (₹2.0L), 61 matched; 38 over-claimed (estimate: 250 claims minus 212 orders that landed from paid platforms, per the rule in `02`).
- Products: the 9 products and MRPs in `Products.dc.html`, with costs giving the margins shown; ZOLA set stock 3, returns 18 %.
- Creatives: the 6 in `Creatives.dc.html` with the CTR curves shown.
- Contacts: 18,420; email opt-in 12,900; WhatsApp 6,100; segments as in `Contacts.dc.html`.
- CiteLadder: 9 topics with visibility (bed cover sets 50 %, cushion covers 25 %, baby gifts 25 %, blankets 10 %, others 0 %).

Do not use real brand or person names anywhere in fixtures. Contacts are "Customer 1xxxx".

## Check scenarios

Each check has `packages/agents/<check>/scenarios/*.json`: a fixture overlay plus expected Action fingerprints. The default demo data must trigger the 12 Actions in `Actions.dc.html`. Add at least one negative scenario per check (no Action expected).

## Engines in tests

`deploy/compose.dev.yaml` profiles: `core` (postgres, redis, mocks), `mail` (listmonk), `flows` (n8n), `crm` (twenty + worker), `wa` (chatwoot + sidekiq), `social` (postiz + temporal + elasticsearch), `bi` (metabase). Every engine profile also starts postgres and redis, and a one-shot `engine-db` that creates the engine databases. Contract tests for an adapter start its profile.

Bootstrap a running profile with `bash deploy/engines/bootstrap.sh <engine|profile|all> [--client <slug>]...`: it creates the admin user and an API credential, then one container per client (Listmonk list and n8n tag `client:<slug>`, Twenty workspace, Chatwoot account, Postiz organisation, Metabase collection `client:<slug>`), and writes the credentials to `.env`. It is idempotent. `bash deploy/engines/check.sh [profile]...` (gate T040) starts each profile alone, waits for health, bootstraps a `demo` client twice and removes the stack. Peak memory per profile measured in the build session: crm ≈ 2 GB, social ≈ 2.7 GB, bi ≈ 2.1 GB, wa ≈ 1 GB, flows and mail under 0.5 GB; start one at a time. Behind a TLS-intercepting proxy, set `DEV_EXTRA_CA_FILE` so Postiz can download Prisma at start. If a profile can't start within the session's memory, record the API exchanges once (`pnpm fixtures:record <adapter>`) when it can, commit them, and run contract tests against the recordings.
