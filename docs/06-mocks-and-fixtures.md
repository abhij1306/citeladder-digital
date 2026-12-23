# 06 — Mocks and fixtures

Mocks exist only for tests, `pnpm eval`, e2e and the demo seed. Production never reaches them: the mock server is a dev dependency (its link is dropped by the images' production install, so nothing there can import it), production refuses an unset `PLATFORM_MCP_URL`, and `scripts/runtime-deps.test.ts` fails if a production entry imports anything under `mocks/`. Real platforms are connected after handover by env vars and connection records only.

## Test server (`mocks/server`, `@citeladder/mocks-server`, Hono)

In memory, one typed dataset (`src/dataset.ts`, zod-parsed; money in paise, dates ISO) rendered in each platform's real response shape. Tests mount it in process (`createApp()`); `pnpm stack:up` runs it on port 4010 for `pnpm dev` and the n8n flow run. Platform routes live in `src/routes/<platform>.ts` and are listed in `createApp` (`src/app.ts`); add a new platform's test routes the same way (one file, one `Platform` entry with its auth and error shape, a prefix in `PLATFORM_PREFIXES` for the throttled scenario).

| Path | Imitates | Used by |
| --- | --- | --- |
| `/meta/:version/...` (insights, campaigns, ad sets, ads, creatives, custom audiences; budget, pause, audience upload; `adimages`, `adcreatives`, `ads`; `ads_archive`) | Meta Marketing API and Ad Library v27.0 | Meta Ads and Ad Library adapter tests, action and launch e2e tests, `e2e/ad-drafts.spec.ts`, n8n flow run |
| `/citeladder/v1/projects/:id/{visibility,sources,objections}` | CiteLadder | CiteLadder adapter and visibility writer tests, platform MCP gateway test, demo seed |
| `POST /google-ads/:version/customers/:id/googleAds:{search,searchStream}`, `POST /ga4/:version/properties/:id:runReport` | Google Ads API (GAQL), GA4 Data API | Platform MCP gateway test |
| `/mcp/{google-ads,meta-ads,ga4,citeladder}` | Platform MCP servers (same tools as `services/platform-mcp`) | `pnpm eval`, agent and skill run tests, demo seed, `pnpm dev` |
| `/media/v1/images/generations`, `/media/mcp`, `/media/runway` | Media generator (`api`, `mcp`, `runway`) | Media generator tests, `e2e/ad-drafts.spec.ts` |
| `POST /google/oauth2/token` | Google OAuth token refresh and service account sign-in | Platform MCP gateway test, direct pull tests |
| `/flipkart/oauth-service/oauth/token`, `/flipkart/sellers/v3/shipments/filter/` (POST, then GET `nextPageUrl`), `/flipkart/sellers/listings/v3/:skus` | Flipkart Seller API (Flipkart's demo orders and listings from `generateMarketplaceDemo`) | Flipkart Seller adapter tests, connection check test |
| `POST /shopify/admin/oauth/access_token`, `POST /shopify/admin/api/:version/graphql.json` (by operation name) | Shopify sign-in and GraphQL Admin API | Direct pull tests, `pnpm dev` |
| `/shopify/admin/api/:version/customers.json`, `POST …/webhooks.json`; `/chatwoot/api/v1/accounts/:id/{contacts,conversations}`; `POST /listmonk/api/tx` | Shopify Admin REST, Chatwoot, Listmonk | n8n flow run (`deploy/n8n/flow-e2e.sh`, gate T044) only |
| `/amazon-sp/{auth/o2/token, orders/v0/orders[/:id/orderItems], fba/inventory/v1/summaries, listings/2021-08-01/items/:sellerId, finances/v0/financialEventGroups[/:id/financialEvents], catalog/2022-04-01/items/:asin, sellers/v1/marketplaceParticipations}` | Amazon LWA and Selling Partner API (seller `A2DEMOSELLER01`; `demo` scenario serves the Amazon rows of `generateMarketplaceDemo`, two November settlements with one refund, one subscription fee and ad deductions; buyer e-mail and postal code present to prove they are dropped) | Amazon SP adapter and `ingest_amazon_sp` tests |
| `/amazon-ads/{auth/o2/token, v2/profiles, sp/campaigns[/list], sp/keywords[/list], sp/targets[/list], sp/campaignNegativeKeywords[/list], reporting/reports[/:id], reports-download/:id}` | Amazon Ads API v3 Sponsored Products (profile `3300000000000001`; `demo` serves the three Amazon campaigns of `generateMarketplaceDemo` with keywords from its search terms, one auto-campaign target and daily report rows; writes change the account and land in the write log) | Amazon Ads adapter tests, Amazon Ads Action e2e test |
| `GET /_admin/log?prefix=`, `POST /_admin/scenario/:name`, `POST /_admin/emit/shopify` | — | Write log for assertions; scenarios `default` (`mocks/fixtures/seed.json`), `empty`, `throttled` (each prefix answers 429 once), `demo`; signed Shopify webhooks |

`src/airbyte-records.ts` renders the demo dataset as Airbyte raw records; only the demo seed and tests load them into `raw_<client>` (`createFixtureIngestor`). The long-running worker loads no fixtures: with `INGEST_MODE=fixture` it skips ingestion and engine pulls for the demo client, whose data comes from `pnpm db:seed` only.

The lead generation demo client (`demo_kitchen_studio`) is written straight into its warehouse tables by `services/worker/src/demo/leads.ts`: three campaigns, leads with no contact details, landing page visits, September to November 2026. Its 28 days from 20 October hold exactly the numbers the `lead_truth` positive scenario quotes; a test compares them.

## Demo client and data generator

`mocks/fixtures/generate.ts` builds deterministic data (seeded RNG) for client **`demo_home_textiles`**: an Indian D2C home-textiles brand (bed cover sets, cushion covers, AC blankets, baby gift sets). November 2026 targets (pinned by `mocks/fixtures/generate.test.ts` and `services/worker/src/reconcile.test.ts`):

- Shopify: 402 orders / ₹9.6L in Nov 2026; 214 matched (₹4.8L); 13 months of history for trends.
- Meta: claims 168 orders (₹2.9L), 96 matched; Google: claims 82 (₹2.0L), 61 matched; 38 over-claimed (estimate: 250 claims minus 212 orders that landed from paid platforms, per the rule in `02`).
- Products: 9 products with MRPs and costs giving the margins on Products; ZOLA set stock 3, returns 18 %.
- Creatives: 6 with fatiguing CTR curves.
- Contacts: 18,420; email opt-in 12,900; WhatsApp 6,100; segments as on Contacts.
- CiteLadder: 9 topics with visibility (bed cover sets 50 %, cushion covers 25 %, baby gifts 25 %, blankets 10 %, others 0 %).
- Marketplaces (`mocks/fixtures/marketplaces.ts`, its own seeded RNG, loaded by `pnpm db:seed` after the Shopify jobs, so Shopify figures and the 12 Actions are unchanged): November sales as new channel rows, about 35 % Amazon (187 orders, ₹6.7L), 10 % Flipkart (92, ₹1.89L) and 5 % quick commerce (Blinkit, Zepto, Instamart) next to Shopify's ₹9.6L, with fees per line, listings, product map, Amazon and Flipkart ad campaigns and Amazon search terms. Planted (pinned by `marketplaces.test.ts` and `reconcile.test.ts`): Zig Zag Kelp Brown profitable on Shopify but losing money on Amazon after fees and ads; Amazon search terms with spend and no sales ("free bed sheet", "cotton bedsheet double cheap", "sofa cushion"); the AC blanket with 4 days of Amazon stock while its ads run; cushion covers 15 % cheaper on Flipkart than on Shopify.

Sample portal reports, one per report format (Flipkart ads; Blinkit, Zepto and Instamart daily sales; Myntra and Nykaa orders), live in `mocks/fixtures/reports/<channel>-<report type>.csv`; the report import tests read them.

Do not use real brand or person names anywhere in fixtures. Contacts are "Customer 10001" to "Customer 28420".

## Check scenarios

Each check has `packages/agents/<check>/scenarios/*.json`: a fixture overlay plus expected Action fingerprints. The default demo data must trigger the 12 demo Actions. Add at least one negative scenario per check (no Action expected).

## Engines in tests

`deploy/compose.dev.yaml` profiles: `core` (postgres, redis, the test server), `mail` (listmonk), `flows` (n8n), `crm` (twenty + worker), `wa` (chatwoot + sidekiq), `social` (postiz + temporal + elasticsearch), `bi` (metabase). Every engine profile also starts postgres and redis, and a one-shot `engine-db` that creates the engine databases. Contract tests for an adapter start its profile.

Bootstrap a running profile with `bash deploy/engines/bootstrap.sh <engine|profile|all> [--client <slug>]...`: it creates the admin user and an API credential, then one container per client (Listmonk list and n8n tag `client:<slug>`, Twenty workspace, Chatwoot account, Postiz organisation, Metabase collection `client:<slug>`), and writes the credentials to `.env`. It is idempotent. `bash deploy/engines/check.sh [profile]...` (gate T040) starts each profile alone, waits for health, bootstraps a `demo` client twice and removes the stack. Peak memory per profile measured in the build session: crm ≈ 2 GB, social ≈ 2.7 GB, bi ≈ 2.1 GB, wa ≈ 1 GB, flows and mail under 0.5 GB; start one at a time. Behind a TLS-intercepting proxy, set `DEV_EXTRA_CA_FILE` so Postiz can download Prisma at start. If a profile can't start within the session's memory, record the API exchanges once (`pnpm fixtures:record <adapter>`) when it can, commit them, and run contract tests against the recordings.
