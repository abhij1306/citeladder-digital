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
| `/ga4/:version/properties/:id:runReport` | GA4 Data API v1beta | Bearer; one date range (`YYYY-MM-DD`, `today`, `yesterday`, `NdaysAgo`); dimensions `date`, `sessionSource`, `sessionMedium`, `sessionSourceMedium`, `landingPage`; metrics `sessions`, `ecommercePurchases` |
| `/citeladder/v1/projects/:projectId/{visibility,sources,objections}` | CiteLadder (no public REST; shape mirrors `visibility_weekly`) | Bearer; `week=YYYY-MM-DD` (latest run by default), `sources?topic=` |
| `/_admin/reset`, `/_admin/log?prefix=`, `GET /_admin/scenario`, `POST /_admin/scenario/:name` | — | Scenarios: `default`, `empty`, `throttled` (each platform prefix answers 429 once) |
| `POST /_admin/emit/shopify` `{ topic, order_id }` | Shopify webhooks | Posts the order or checkout payload to every registered webhook for the topic, signed with `X-Shopify-Hmac-Sha256` (`MOCKS_SHOPIFY_WEBHOOK_SECRET`) |

Google Ads, Meta and WhatsApp Cloud follow in PR-04b (see `docs/decisions.md`).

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

`deploy/compose.dev.yaml` profiles: `core` (postgres, redis, mocks), `mail` (listmonk), `flows` (n8n), `crm` (twenty), `wa` (chatwoot), `social` (postiz), `bi` (metabase). Contract tests for an adapter start its profile. If a profile can't start within the session's memory, record the API exchanges once (`pnpm fixtures:record <adapter>`) when it can, commit them, and run contract tests against the recordings.
