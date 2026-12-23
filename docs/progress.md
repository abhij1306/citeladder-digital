# Progress

One row per merged PR (GitHub number in brackets). Builders add their row inside their own PR. The PR plan is in `docs/10-plan.md`; details of each PR are in its description on GitHub.

**Current milestone:** M7 (Marketplaces), MP-1 to MP-6 merged; M7 gate next. M0 to M6 passed; final acceptance passed 2026-12-05.

| PR | Date | Summary |
| --- | --- | --- |
| PR-01 (#3) | 2026-12-04 | Monorepo scaffold, lint/test tooling, `pnpm gate`, dev stack and mock server skeleton |
| PR-02 (#4) | 2026-12-04 | `packages/core` (domain, money, time, Action schema) and `packages/db` (core schema, clients, roles, seed) |
| PR-03 (#6) | 2026-12-04 | Design direction, `packages/ui` theme and components, `/ui` route |
| PR-04 (#5) | 2026-12-04 | Mock core with Shopify, GA4 and CiteLadder routes |
| PR-04b (#7) | 2026-12-04 | Mock Google Ads, Meta and WhatsApp routes |
| PR-05 (#10) | 2026-12-04 | Clean schema and views per client |
| PR-05b (#12) | 2026-12-04 | Deterministic demo data generator |
| PR-06 (#14) | 2026-12-04 | Ingestion into raw tables: fixture loader and Airbyte client |
| PR-06b (#17) | 2026-12-04 | Worker, refresh and order matching; demo numbers reconcile |
| PR-07 (#13) | 2026-12-04 | actions-mcp and warehouse-mcp |
| PR-08 (#16) | 2026-12-04 | Mock MCP servers and agent runtime (managed and fake) |
| PR-09 (#19) | 2026-12-04 | Five checks and the scenario eval harness |
| PR-10 (#22) | 2026-12-04 | Four more checks; eval at 100 % |
| PR-11 (#25) | 2026-12-04 | Agent runs in the worker; Meta Ads writes |
| PR-12 (#27) | 2026-12-04 | Execution, measurement, guardrails; eval report |
| PR-13 (#9) | 2026-12-04 | App shell, auth and admin |
| PR-14 (#28) | 2026-12-04 | Home and Revenue truth |
| PR-15 (#31) | 2026-12-05 | Actions and Action detail |
| PR-16 (#30) | 2026-12-05 | Products with cost upload; Creatives |
| PR-17 (#29) | 2026-12-05 | Connections and agents |
| PR-18 (#8) | 2026-12-04 | Engine compose profiles and bootstrap |
| PR-19 (#20) | 2026-12-04 | Listmonk and Chatwoot adapters |
| PR-20 (#21) | 2026-12-04 | Twenty and Postiz adapters with consent sync |
| PR-21 (#23) | 2026-12-04 | n8n adapter and flow templates |
| PR-22 (#24) | 2026-12-04 | Campaigns screen |
| PR-23 (#26) | 2026-12-04 | Flows and Contacts screens |
| PR-24 (#11) | 2026-12-04 | Production compose; install, upgrade, uninstall |
| PR-25 (#18) | 2026-12-04 | Airbyte production path, backups and monitoring |
| PR-26 (#32) | 2026-12-05 | Security hardening and nightly install CI |
| PR-28b (#15) | 2026-12-04 | Plan for skills, competitor ads and ad creation (M5b) |
| PR-G34 (#33) | 2026-12-05 | M3 and M4 gate fixes: e2e gaps, not-found page |
| PR-fix-nightly (#34) | 2026-12-05 | Image build CA secret fix |
| PR-29 (#36) | 2026-12-05 | Skills runtime, skill runs and API |
| PR-30 (#39) | 2026-12-05 | Skills screen, report page, four more skills |
| PR-31 (#35) | 2026-12-05 | Competitor ad data, sources and asset store |
| PR-32 (#38) | 2026-12-05 | `competitor_ads` check and Competitor ads screen |
| PR-33 (#37) | 2026-12-05 | Ad drafts and media generator slot |
| PR-34 (#40) | 2026-12-05 | Launch ads on Meta |
| PR-G5b (#41) | 2026-12-05 | M5b gate: launch e2e, isolated demo counts |
| PR-27 (#42) | 2026-12-05 | Full regression and visual pass |
| PR-28 (#43) | 2026-12-05 | Handover, operator guide, known limits |
| PR-27a (#44) | 2026-12-05 | Console engine writes through worker jobs |
| PR-fix-production-wiring (#45) | 2026-12-05 | Per-client worker settings, client ids, media tokens |
| PR-final-acceptance (#46) | 2026-12-05 | Worker runtime dependency fix; final acceptance |
| PR-fix-typography-ui (#47) | 2026-12-05 | 500 weight cap, Instrument Sans, screenshot fixes |
| PR-mcp-gateway (#48) | 2026-12-05 | Platform MCP gateway for agent reads |
| PR-data-writers-a (#49) | 2026-12-05 | Connection checks and CiteLadder visibility |
| PR-security-hardening (#50) | 2026-12-05 | Warehouse reader role, writer runtime, sealed generator token, Shopify HMAC gate |
| PR-data-writers-b (#51) | 2026-12-05 | Flow attribution, segment membership, competitor ad pulls |
| PR-final-acceptance-2 (#52) | 2026-12-05 | Demo flow results agree with Home; final acceptance re-run |
| PR-live-eval (#53) | 2026-12-05 | Live writer eval and prompt limit fix |
| PR-ci-parallel (#54) | 2026-12-05 | CI as parallel jobs behind the `checks` aggregate |
| PR-mock-cleanup (#55) | 2026-12-05 | Test-only mock server; design HTML and screenshots removed |
| PR-docs-trim (#56) | 2026-12-05 | Docs trimmed to current content; `11-additions` merged; M7 Marketplaces planned |
| MP-1 (#57) | 2026-12-05 | Marketplace channel data model (`orders.channel`, product map, listings, fees, report imports, search terms, marketplace ad platforms), channel views (`v_home_kpis_by_channel`, `v_product_margin_by_channel`, `v_channel_mix`, `v_stock_cover`), demo channel data; Shopify numbers and 12 Actions unchanged |
| MP-4 | 2026-12-05 | T083: `flipkartSeller` adapter (token, seller-fulfilled order lines, listings with price, MRP and stock; no writes) with mock Seller API routes; `importReport` with one zod format per report (Flipkart ads, Blinkit, Zepto, Instamart, Myntra, Nykaa) and sample files, whole-file rejection with reasons, period replace without duplicates; connection kinds `flipkart_seller`, `report_upload` with checks. Deferred: scheduled Flipkart pull job (adapter only) |
| MP-2 | 2026-12-05 | T081: `amazonSp` adapter (LWA token; orders, items, FBA inventory, listings, settlements and events, catalog; no writes), `ingest_amazon_sp` job (hourly :10 IST) filling orders, lines, fees, listings and new ASINs with no buyer data, mock SP-API routes, connection kind `amazon_sp` (migration 0011) |
| Conversion funnel | 2026-12-23 | GA4 adapter and daily `pull_ga4`, `landing_page_events_daily`, Landing pages screen with steps, devices and landing pages, for stores and lead generation clients |
| Landing page test log | 2026-12-23 | `page_tests` (migration 0026), Tests tab with new test, result, cautions and decision; measured from GA4 or entered from another tool |
| Landing page checks | 2026-12-23 | `client_sites`, `page_audits`, `page_findings` (migration 0029), guarded page reader and 23 rules in `packages/adapters/page-audit`, `page-audits` queue, Page checks tab |
| Page problems for approval | 2026-12-23 | Send for approval on a page check, `landing_page_conversion` measurement with a chance test, Page check label on Actions |
| Video ads and safe retries | 2026-12-23 | Video ads in drafts and launches with a cover image, several visuals per upload, every ad set checked before the first write, no repeated ad creation, waits on Meta limits. Mock Meta only |
| Bulk launch from an ad sheet | 2026-12-23 | Import up to 100 ads across campaigns and ad sets from one CSV, every row checked and every ad set confirmed with Meta; one approval per batch; readable ad names; covers can be replaced; a launch that gives up lists its live and paused ads. Mock Meta only |

## Blocked

None.

## Milestone gates

| Milestone | Date | Result |
| --- | --- | --- |
| M0 to M5 | 2026-12-04 | Passed (lint, typecheck, tests, adapter contract tests, e2e with axe, install smoke test) |
| M5b | 2026-12-05 | Passed: eval 100 % fake incl. skills and `competitor_ads`; e2e Skills, Competitor ads, ad drafts through launch |
| M6 | 2026-12-05 | Passed; final acceptance items 1 to 6 passed on `main` c01604d (1,008 tests, 81 e2e, eval 34/34, nightly install run 47496716502) |
| MP-3 | 2026-12-05 | T082: `amazonAds` adapter (LWA; campaigns, keywords, targets, negatives; campaign, keyword, target, search-term and product reports; approved negative, bid, pause and budget writes with a state re-check), executor `amazon_ads` (negatives, bids, pause, budget shift; drift aborts with a note), `marketplace_ads` check (daily 06:30) with positive and negative scenarios and measurement queries `search_term_waste`, `campaign_acos`, mock Ads API routes, connection kind `amazon_ads` (migration 0012). Eval 36/36; 12 demo Actions unchanged. Deferred: `ingest_amazon_ads` report pull |
| MP-5 (#61) | 2026-12-05 | T084: `profit_by_product` per channel after fees and ads (pause single-product marketplace campaigns or reprice on the channel), `feed_audit` listing audit (price parity, missing/inactive/out-of-stock listings, thin content), new `stock_cover` check (migration 0013), `budget_anomalies` on Amazon spend and ACoS, Keyword audit and Search-term waste read Amazon terms, new `channel_mix` skill, optional `channel` on `fix_price`/`fix_listing`, measurement queries `channel_product_margin`, `channel_units`; demo loads channel data before checks; test that revenue truth reads never change with marketplace sales. Eval 48/48 fake; demo Actions still 12 |
| MP-6 (#62) | 2026-12-05 | T085: Marketplaces screen `/c/[client]/marketplaces` (per-channel cards: sales, fees, ad spend, margin after fees and ads, stock-outs, last data date; tabs Products by channel, Ads, Listing health, Imports), upload page with rejected rows and missing periods (`POST /api/c/:client/report-imports` on `importReport`), Channel menu on Home, Products and Revenue truth (marketplace ad sales labelled attributed by the marketplace), Sales channels card on Connections with level and last data date; e2e `marketplaces.spec.ts` (Kelp on Amazon −₹5,089, malformed Blinkit report reasons, axe, light/dark, 390). Deferred: none |
| CR-1 (#74) | 2026-12-23 | Creator campaigns, storage half: tables `creators`, `creator_campaigns`, `creator_bookings`, `creator_deliverables` (migration 0017), sealed contact details with `CREATOR_CONTACT_KEY`, usage rights with expiry, `creatorSales` counts Shopify orders per creator code from the campaign start (one order, one creator) and flags orders another channel also matched, demo creators. No screens yet. |
| CR-2 | 2026-12-23 | Creators screens `/c/[client]/creators` and `/c/[client]/creators/[campaign]`, their API routes, sealed contact details with an admin-only, audited view, usage rights form, list limits enforced on write, sidebar entry, e2e `creators.spec.ts`. |
| T074 scores | 2026-12-23 | Creative scoring by format, angle and offer: clean migration 0009 (`creatives.title`, `creatives.body`, table `creative_ads`), Meta single-image link ads no longer labelled Carousel, "What works for this client" on Creatives, a score with range and evidence on each draft ad, and every ad's score in the launch approval. Mock Meta and sample data only. |
| CR-3 | 2026-12-23 | AI creator scripts: `runWriter` task `creator_script`, table `creator_scripts` (one per campaign, the last script stays while a rewrite runs or fails), `ads` queue job, Video script card, eval scenario `winter_quilt`. Not yet run live. |
| CR-4 | 2026-12-23 | Creator content in ads: Use in an ad copies approved content into an open ad draft (`creator_ad_assets`), rights checked when it is added, sent for approval and launched, and Needs attention names launched ads whose rights ended. Ads already running are not paused automatically. |
| CR-5 | 2026-12-23 | AI videos with Runway: generator kind `runway`, `ad_visuals` queue, Start from a picture on ad drafts, progress and failure kept on the draft, Admin, Service keys, AI videos to enter the key, model and limits, prices in the operator guide. Tested on a mock only. |
