# 05 — Adapters

Adapters wrap only the API calls the Console and worker need. They live in `packages/adapters/<name>/`, share one interface, and never hold product logic.

```ts
interface Adapter<Cfg> {
  kind: ConnectionKind;
  health(cfg: Cfg): Promise<HealthResult>;
  pull?(cfg: Cfg, since: Date): AsyncIterable<WarehouseRecord>;   // engine → c_<client>
  // writes are explicit named methods per adapter, each idempotent with a client-supplied key
}
```

Every adapter: typed request/response (zod), retries with backoff on 429/5xx, idempotency keys on writes, structured logs, base URL from env, contract tests against the real engine container (profile in `deploy/compose.dev.yaml`) **or** recorded fixtures when the container can't run in the session.

**Before writing any adapter, read that engine's current API docs** and pin the image version you tested against in `deploy/versions.env`. If the API differs from the table below, follow the real API, keep the method names, and note it in `docs/decisions.md`.

| Adapter | One container per client | Reads (pull → table) | Writes (Console) | Deep links | Test target |
| --- | --- | --- | --- | --- | --- |
| `listmonk` | Lists tagged `client:<slug>`; one sender per client | Campaign stats → `messaging_daily`; lists → segments sizes | `scheduleCampaign`, `pauseCampaign`, `sendTest` | Campaign editor | Real container (light) |
| `chatwoot` | One account per client; WhatsApp inbox on Cloud API | Campaign stats, template status → `messaging_daily` | `scheduleWhatsappCampaign` (approved template + segment) | Conversation inbox | Real container if memory allows, else fixtures |
| `twenty` | One workspace per client | People (hashed into `contacts`), segments (views/filters) → `segments`; for lead generation clients opportunities → `leads`, adding the text fields `leadSource`, `utmSource`, `utmMedium`, `utmCampaign` and `adCampaignId` to the opportunity object | `createSegment`, `updateConsent`, `addFormLeads` (person and opportunity from an ad lead form, only while the client's lead form switch is on; adds the text field `adLeadId`) | Person record | Real container if memory allows, else fixtures |
| `n8n` | Workflows tagged `client:<slug>`; templates in `deploy/n8n/templates/` | Executions per node → `flow_steps_daily` | `setActive`, `updateParams` (wait durations, offer code/value via workflow static data), `createFromTemplate` | Workflow canvas | Real container (light) |
| `postiz` | One organisation per client | Posts + stats → `social_posts` | `schedulePost`, `pausePost` | Post editor | Fixtures (heavier image) |
| `metaAds` | Ad account per client | Via ingestion; creative stats → `creative_daily` | `applyBudget(campaign, daily_budget_paise)`, `pauseAd`, `retireCreative`, `syncCustomAudience(segment)`, `createAds(ad set, ads)` | Ads Manager URL | Mock server |
| `googleAds` | Ad account per client | Via ingestion; impression share, search terms | none (manual) | Google Ads URL | Test server (MCP tools; REST for the gateway test) |
| `shopify` | Store per client | Via ingestion (direct pulls or Airbyte); webhooks → n8n | none | Admin order/product URL | Mock server (GraphQL); demo seed; n8n flow run |
| `ga4` | Property per client | Visits by landing page, device and event → `landing_page_events_daily` | none | — | Test server (REST; MCP tools) |
| `citeladder` | Project per client | Topic visibility → `visibility_weekly`; objections for `customer_voice_copy` | none | CiteLadder project URL | Mock server |
| `competitorAds` (`competitor-ads`) | Per client competitor list | Manual capture, Meta Ad Library `ads_archive`, SearchApi `meta_ad_library` → `competitor_ads` | none | Ad Library URL | Mock server |
| `mediaGenerator` (`media-generator`) | Install-level | — | `generate` (`api`: `POST <endpoint>/v1/images/generations`; `mcp`: one tool call; `runway`: start a task, read it every 5 seconds for up to 10 minutes, download the MP4), person-started only | — | Mock server |
| `amazonSp` (`amazon-sp`) | Seller account per client (connection external ref = seller id) | Orders, order items (no buyer data), FBA inventory, listings, financial event groups and their events, catalog items → `orders`, `order_lines`, `marketplace_fees`, `listings`, `product_channel_map` | none | — | Mock server |
| `amazonAds` (`amazon-ads`) | Advertising profile per client (`AMAZON_ADS_PROFILE_ID_<SLUG>` = connection external ref) | Sponsored Products campaign, keyword, target, search-term and advertised-product reports (v3 async, daily); campaigns, keywords, targets, campaign negative keywords | `addNegativeKeywords`, `planBids` / `applyBids`, `pauseCampaign`, `setCampaignBudget` (approved Actions only, state re-check first) | — | Mock server |
| `assetStore` (`asset-store`) | Prefix per client in the backup bucket | Private competitor and ad-draft assets | `put`, `get` | — | Unit tests |
| `flipkartSeller` (`flipkart-seller`) | Seller account per client (self-access app) | Seller-fulfilled order lines (no buyer data), listing price, MRP and stock | none | — | Mock server |
| `whatsappCloud` (no separate adapter) | WABA per client, connected in Chatwoot | Template approval status (not read yet) | none (sends go through the Chatwoot adapter) | — | Chatwoot adapter tests |

`@citeladder/adapters/meta-ads` writes with a state re-check first (`drifted` / `unchanged` / `refused` / `applied`), Ads Manager links in `links.ts`, contract tests against the in-process mock and its `/_admin/log`. `createAds` (`create-ads.ts`): `POST act_<id>/adimages` (`bytes`), `adcreatives` (`object_story_spec.link_data` on the client's page, `META_PAGE_ID_<SLUG>`), `ads` (`status: PAUSED`), read-back, then `status: ACTIVE`; it stops at the first refused ad and reports live and paused ads.

`packages/ingest/src/direct` reads directly connected accounts. Shopify: GraphQL Admin API 2026-10 with the app's client credentials (24-hour token) or an Admin API token; it waits by the reported query cost and asks for smaller pages when a query is too expensive. Meta: Marketing API v27.0 with the token in the `Authorization` header, 14 ad days at a time, halved when Meta says a request is too large; throttle codes pause the pull until the time Meta gives. Google Ads: API v26 `googleAds:search` with a service account or an OAuth refresh token; no developer token (Google retired them on 2026-09-09; access now belongs to the Cloud project). Performance Max campaigns have no ads in Google, so their day totals are stored as one ad whose id is the campaign id. Error texts are stored with the credentials removed.

`@citeladder/adapters/citeladder` reads `GET /v1/projects/<project>/visibility[?week=]` with a bearer token (`CITELADDER_API_BASE`, `CITELADDER_API_TOKEN` sealed in `core.secrets`); a week with no run answers `null`. `citeladderHealth` reads the latest run. Contract test against the in-process mock.


`@citeladder/adapters/flipkart-seller` gets a token from `GET <base>/oauth-service/oauth/token?grant_type=client_credentials&scope=Seller_Api` with the client's app id and secret (Basic; `FLIPKART_APP_ID_<SLUG>`, `FLIPKART_CLIENT_SECRET_<SLUG>` sealed in `core.secrets`, `FLIPKART_API_BASE` default `https://api.flipkart.net`), then reads `POST /sellers/v3/shipments/filter/` (`postDispatch` SHIPPED/DELIVERED and `cancelled`, by order date, pages of 20 through `nextPageUrl`) and `GET /sellers/listings/v3/<up to 10 SKUs>` (price, MRP, stock summed over locations). The order filter skips Flipkart Advantage orders; those come from report uploads. Contract test against the in-process mock.

`@citeladder/adapters/amazon-sp` exchanges the client's LWA refresh token (`AMAZON_SP_LWA_URL`, `AMAZON_SP_CLIENT_ID`, `AMAZON_SP_CLIENT_SECRET`, `AMAZON_SP_REFRESH_TOKEN_<SLUG>`) for an access token sent as `x-amz-access-token` to `AMAZON_SP_API_BASE` (no SigV4). Reads: `GET /orders/v0/orders` (`LastUpdatedAfter`), `/orders/v0/orders/{id}/orderItems`, `/fba/inventory/v1/summaries`, `/listings/2021-08-01/items/{sellerId}`, `/finances/v0/financialEventGroups` and `/{id}/financialEvents`, `/catalog/2022-04-01/items/{asin}`; health reads `/sellers/v1/marketplaceParticipations`. Marketplace `AMAZON_SP_MARKETPLACE_ID` (default Amazon.in `A21TJRUUN4KGV`). No writes; restricted data tokens are never requested. Both URLs must be https except on local or `.test` hosts; the access token is refreshed a minute before it expires; amounts must be INR; a list that would exceed `LIMITS.engineListPages` fails instead of returning partial rows. Contract tests against the in-process mock.

## Deep links

`packages/adapters/<name>/links.ts` builds URLs to the engine's own screen for a given record, on the engine's subdomain (Cloudflare Access already logged the user in). Open in a new tab with an "Opens Listmonk" label.

## n8n flow templates (ship these)

`abandoned_checkout` (Shopify checkout webhook → wait 1 h → WhatsApp template via Chatwoot → branch on order → wait 24 h → email via Listmonk with code → add to Meta retargeting audience → exit after 7 days), `welcome_series`, `repeat_purchase`, `win_back`. Parameters (wait times, code, discount value) live in workflow static data so the Console can edit them.

`@citeladder/adapters/amazon-ads` exchanges the client's LWA refresh token (`AMAZON_ADS_LWA_URL`, `AMAZON_ADS_CLIENT_ID`, `AMAZON_ADS_CLIENT_SECRET`, `AMAZON_ADS_REFRESH_TOKEN_<SLUG>`; the LWA helper is shared with `amazon-sp`) lazily and sends `Authorization: Bearer`, `Amazon-Advertising-API-ClientId` and `Amazon-Advertising-API-Scope: <profile>` to `AMAZON_ADS_API_BASE` (India: `https://advertising-api-eu.amazon.com`). Reads: `GET /v2/profiles` (health), `POST /sp/campaigns/list`, `/sp/keywords/list`, `/sp/targets/list`, `/sp/campaignNegativeKeywords/list` (v3 media types, `nextToken` pages), and reports through `POST /reporting/reports` (`spCampaigns`, `spTargeting` split by keyword type into keyword and target reports, `spSearchTerm`, `spAdvertisedProduct`; `DAILY`, `GZIP_JSON`), polled at `GET /reporting/reports/{id}` and downloaded from the returned URL without our token. Writes answer 207 multi-status; any per-item error is a refusal. Amounts are rupees on the wire and paise in our code. Contract tests against the in-process mock.
