# 10 — Build plan

Work ships as **pull requests**, grouped in the [PR plan](#pr-plan) below. Each PR is built by one fresh builder subagent that closes when the PR merges (see `CLAUDE.md`). The task tables say what each task delivers, the docs to read and its gate (`pnpm gate T0xx`). Status lives in `docs/progress.md`, not here.

Agents: `infra`, `data`, `backend`, `ai`, `frontend`, `qa` (all in `.claude/agents/`), reviewed by `reviewer`.

## M0 — Foundation

| ID | Title | Agent | Depends | Read | Delivers | Gate |
| --- | --- | --- | --- | --- | --- | --- |
| T001 | Monorepo scaffold | infra | — | 01 | pnpm + Turborepo workspace per `01` layout; strict tsconfig; ESLint, Prettier; Vitest; Playwright config; `pnpm gate` script reading this table; `pnpm check:policy` wired to `scripts/check-policy.mjs` (already in the repo: no comments, no `useEffect`); ESLint rules from `docs/engineering-guidelines.md` (`max-params: 3`, `no-console`, `no-non-null-assertion`, `no-explicit-any`, `no-nested-ternary`, `no-restricted-imports` for `useEffect`); `.github/pull_request_template.md`; `sonar-project.properties`; `.env.example`; `.gitignore`; branch protection on `main` requiring CI (via `gh api`; if refused, record it) | `pnpm i && pnpm lint && pnpm typecheck && pnpm check:policy && pnpm test` |
| T002 | Dev stack and mock server skeleton | infra | T001 | 06, 07 | `deploy/compose.dev.yaml` with profile `core` (postgres 16, redis, mocks); `mocks/server` Hono app with `/health`, `/_admin/reset`; `pnpm stack:up/down` | `pnpm stack:up && curl -fs localhost:4010/health` |
| T003 | Database core | data | T001, T002 | 02 | `packages/db`: Drizzle schema for `core`, migrations, `createClient()` creating schemas + `agent_ro_<client>` role + default checks; seed admin user | migration test: create/archive client, role can't read other schema |
| T004 | Core domain package | backend | T001 | 02, 03 | `packages/core`: types, money (paise) and INR formatting (₹, lakh), time (client tz), Action zod schema + JSON Schema export, AI domains list | unit tests ≥ 95 % lines in money/time/action |
| T005 | UI package and theme | frontend | T001 | 04, design/tokens.json | `docs/design/direction.md` first: study boardui.com and its MIT repo, then define the Console's new look (shell, page header, KPI/chart cards, tables, Action cards, AI summary, states) and a per-screen layout for all 10 screens using the mockups' content; then `packages/ui`: shadcn on Radix init, theme.css mapping tokens (light/dark), fonts, base components (Button, Card, Table, Tabs, Badge, Stat, KpiRow, Sidebar, PageHeader, EmptyState, Skeleton, AiSummary, ChartCard) | `pnpm --filter ui test` + a `/ui` demo route renders in Playwright with axe clean |

**M0 gate**: `pnpm lint && pnpm typecheck && pnpm test`; CI green.

## M1 — Data

| ID | Title | Agent | Depends | Read | Delivers | Gate |
| --- | --- | --- | --- | --- | --- | --- |
| T010 | Mock platform APIs | data | T002 | 06 | Shopify, Google Ads, Meta, WhatsApp Cloud, GA4, CiteLadder endpoints with real field names; write log; scenarios | mock contract tests per prefix |
| T011 | Demo data generator | data | T003, T010 | 06 | Deterministic `demo_home_textiles` data (13 months), loaded into mocks | generator snapshot test; Nov 2026 totals equal the targets in `06` |
| T012 | Clean schema and views | data | T003 | 02 | `c_<client>` tables, views `v_*` in `packages/db/views/*.sql`, applied per client | view tests on a fixture DB |
| T013 | Ingestion | data | T011, T012 | 02, 07 | Fixture loader (raw tables in Airbyte shape) and Airbyte client (trigger sync, poll status) behind one `Ingestor` interface; env selects | ingest demo → raw row counts as expected |
| T014 | Worker, refresh and matching | backend | T004, T012, T013 | 01, 02 | `services/worker` with BullMQ queues + schedules from `02`; `refresh`, `match_orders`, `pull_engines` stub | matching unit tests (all rules) + job integration test |
| T015 | Numbers reconcile with the demo targets | qa | T014 | 06 | Test asserting Home, Revenue truth, Products figures for Nov 2026 equal the demo targets in `06` | that test passes |

**M1 gate**: all tests; `pnpm db:seed` then `v_home_kpis` returns ₹4.8L attributed, 214 orders.

## M2 — AI layer

| ID | Title | Agent | Depends | Read | Delivers | Gate |
| --- | --- | --- | --- | --- | --- | --- |
| T020 | actions-mcp | ai | T003, T004 | 03 | MCP server with `actions.create`, `actions.list_open`; all 6 enforcement rules with agent-readable rejection reasons | rule-by-rule tests |
| T021 | warehouse-mcp | ai | T012 | 03, 08 | `sql.query`, `sql.schema`; per-client role; timeouts; row cap; query log | isolation test (cross-client read fails), timeout test |
| T022 | Mock MCP servers | ai | T010 | 03, 06 | `/mcp/google-ads`, `/mcp/meta-ads`, `/mcp/ga4`, `/mcp/citeladder` read tools on fixtures | MCP client test lists and calls each tool |
| T023 | Agent runtime | ai | T020, T021, T022 | 03 | `AgentRuntime`, `FakeRuntime`, `ManagedAgentsRuntime` (read current Claude docs; fall back to `AgentSdkRuntime` per `03`) | fake runtime tests; `@live` smoke test when key present |
| T024 | Nine checks | ai | T023 | 03, 06 | `packages/agents/<check>/` × 9 with instructions, tools, defaults, scenarios (positive + negative); measurement queries | `pnpm eval` with FakeRuntime = 100 % |
| T025 | Agent runs in worker | backend | T014, T023 | 03 | `agent_run` job, schedules per check, budgets, run records, screen summaries, decline-reason context | integration: refresh → runs → 12 demo Actions in `to_review` |
| T026 | Meta Ads adapter (writes) | backend | T010 | 05 | `metaAds.applyBudget/pauseAd/retireCreative/syncCustomAudience` against mock | contract tests; writes appear in mock log |
| T027 | Execution and measurement | backend | T025, T026 | 03 | `execute_action` (all executors), drift re-check, manual detection, `measure_action`, guardrail alerts | e2e job test: approve → executed → measured (time-travel clock) |
| T028 | Live eval | ai | T024, T025 | 03 | Run `pnpm eval` with `AGENT_RUNTIME=managed` if `ANTHROPIC_API_KEY` set; tune instructions to the quality bar; write `docs/eval-report.md` | report meets bar, or records why skipped |

**M2 gate**: all tests; eval 100 % fake; demo client has the 12 demo Actions.

## M3 — Console core

| ID | Title | Agent | Depends | Read | Delivers | Gate |
| --- | --- | --- | --- | --- | --- | --- |
| T030 | Shell, auth, admin | frontend | T005, T003 | 04, 08 | App shell, sidebar, client switcher, CF Access JWT auth + dev mode, `/admin` clients/users, audit log | e2e: login (dev), switch client, admin creates client |
| T031 | Home | frontend | T030, T015, T025 | 04 | Route + API per `04` | e2e + visual check vs `direction.md`; numbers pinned in `e2e/home-revenue.spec.ts` |
| T032 | Actions and Action detail | frontend | T030, T027 | 04 | List tabs/counts, detail, approve/edit/decline/done, event timeline | e2e approve → status changes; decline requires reason |
| T033 | Revenue truth | frontend | T030, T015 | 04 | Screen + API | e2e + visual |
| T034 | Products and cost upload | frontend | T030, T015 | 04 | Screen + CSV upload with validation | e2e + visual |
| T035 | Creatives | frontend | T030, T025 | 04 | Screen + "Draft a creative brief" (raises a `creative_brief` Action via runtime) | e2e + visual |
| T036 | Connections and agents | frontend | T030, T025 | 04 | Connections list/wizard, agents table with on/off, run now, cost | e2e |

**M3 gate**: e2e for all M3 screens, axe clean, screenshots saved to `test-results/screens/M3/`.

## M4 — Engines, adapters, run screens

| ID | Title | Agent | Depends | Read | Delivers | Gate |
| --- | --- | --- | --- | --- | --- | --- |
| T040 | Engine profiles and bootstrap | infra | T002 | 05, 06, 07 | Compose profiles `mail`, `flows`, `crm`, `wa`, `social`, `bi`; bootstrap scripts (API keys, per-client containers); pinned `versions.env` | each profile starts and passes health (or recorded as fixture-only with reason) |
| T041 | Listmonk adapter | backend | T040, T014 | 05 | Pull + writes + links | contract tests |
| T042 | Chatwoot adapter | backend | T040, T014 | 05 | Pull + WhatsApp campaign + links | contract tests |
| T043 | Twenty adapter and consent | backend | T040, T014 | 05, 08 | Contacts hashing sync, segments, consent updates | contract + consent tests |
| T044 | n8n adapter and flow templates | backend | T040, T014 | 05 | Adapter + 4 templates; abandoned checkout runs against mocks (Shopify webhook → Chatwoot → Listmonk → Meta audience) | flow e2e on mocks |
| T045 | Postiz adapter | backend | T040, T014 | 05 | Pull + schedule/pause + links | contract tests (fixtures allowed) |
| T046 | Campaigns screen | frontend | T041, T042, T045 | 04 | Screen + writes + deep links | e2e + visual |
| T047 | Flows screen | frontend | T044 | 04 | Flow detail + param edits + on/off | e2e + visual |
| T048 | Contacts and segments screen | frontend | T043 | 04 | Screen + create segment + audience sync | e2e + visual |

**M4 gate**: all adapters' contract tests; e2e for every screen; screenshots `test-results/screens/M4/`.

## M5 — Production and install

| ID | Title | Agent | Depends | Read | Delivers | Gate |
| --- | --- | --- | --- | --- | --- | --- |
| T050 | Production compose | infra | T040 | 07 | `compose.apps.yaml`, Dockerfiles for console/worker/MCP servers, Caddy, cloudflared, healthchecks | `docker compose config` + images build |
| T051 | install / upgrade / uninstall | infra | T050 | 07 | Scripts per `07`, interactive + `--non-interactive` | shellcheck; install in fresh Ubuntu container (non-interactive, mock domain) brings stack healthy |
| T052 | Airbyte production path | data | T013, T050 | 07 | `install-airbyte.sh`, connection templates, worker trigger + status | unit tests against a mocked Airbyte API |
| T053 | Backups and monitoring | infra | T050 | 07 | Backup timer, restore test, Uptime Kuma provisioning, Slack alerts | restore test script passes in container |
| T054 | Security hardening | backend | T043, T027 | 08 | Token encryption, gitleaks + audit in CI, consent enforcement, execution drift checks | security tests |
| T055 | Nightly install CI | infra | T051 | 07 | Nightly workflow building images + install smoke test | workflow valid (act or dry run) |

**M5 gate**: install smoke test passes; CI green.

## M5b — Skills, competitor ads, ad creation

Spec: Skills, Competitor ads and Ad creation in `docs/03-ai-layer.md`, tables in `docs/02-data-model.md`, screens in `docs/04-console-ui.md`. Runs after PR-26 and before PR-27, so the final regression and handover docs cover it. The 12 demo Actions from the 9 checks stay as they are; Actions from `competitor_ads` and skills are counted separately.

| ID | Title | Agent | Depends | Read | Delivers | Gate |
| --- | --- | --- | --- | --- | --- | --- |
| T070 | Skills runtime | ai (+ backend) | T027, T028 | 02, 03, 08 | `skills`, `skill_runs` tables and nullable `skill_run_id` on `actions` (composite FK with `client_id`); `skill_run` BullMQ job through `AgentRuntime` with the checks' read-only tools plus `actions.create`; fixed report JSON (`answer`, `findings[]`, `actions_raised[]`, `caveats[]`); per-skill token cap and 10-minute limit; per-client daily skill spend cap (default ₹1,500); skills API (`GET /api/c/:client/skills`, `POST …/skills/:key/runs`, `GET …/skill-runs`, `GET /api/skill-runs/:id`); skill folders `packages/agents/skills/<skill_key>/` and eval harness (fails a scenario when a report figure is not in the evidence); skills Keyword audit and Search-term waste | `pnpm eval` with FakeRuntime = 100 % on both skills' scenarios; isolation test (a skill run cannot read another client's schema or call a platform write); daily-cap test (run refused with reason) |
| T071 | Skills screen and remaining skills | frontend (+ ai) | T070, T030 | 04, 03 | Skills screen under Insights (skill cards, Run with inputs form, run history), "Run a skill" on Home, Products, Creatives, Campaigns; report page (answer, findings, evidence, raised Actions, cost, run time, queued/running/failed/budget-stopped states, Retry); export as PDF and Markdown; skills Landing page check, Campaign post-mortem, Product deep dive, Client month report with scenarios | e2e on the demo client: run Keyword audit → report shows the demo's wasted terms → its Action appears in To review naming the skill; e2e: daily cap disables Run with the reason; `pnpm eval` FakeRuntime = 100 % on all 6 skills; axe clean |
| T072 | Competitor ad data | data (+ backend) | T012, T010 | 02, 06, 08 | `competitors`, `competitor_ads`, `competitor_ad_checks` (per client); `CompetitorAdSource` with manual capture, Meta `ads_archive` adapter (mock route with real field names; disabled without a token) and a licensed-provider stub; private asset storage in the backup object store; demo data: 4 competitors, 40 captured ads with dates | contract test of the `ads_archive` adapter against the mock route (and disabled when no token); demo-data test (4 competitors, 40 ads); asset access test (no asset without an authenticated Console session) |
| T073 | Competitor ads check and screen | ai + frontend | T072, T024, T030 | 03, 04 | `competitor_ads` check (Monday 07:00 client time, after `revenue_truth`): long runners, new angle or offer, concept tested hard, gaps; weekly brief and up to 2 `creative_brief` Actions; thin coverage raises nothing; Competitor ads screen under Insights (brief, filters, ad grid, Add ad with Claude tagging, Re-check due, ad detail drawer); Creatives links to competitor-gap briefs | `pnpm eval` FakeRuntime = 100 % on `competitor_ads` (demo data flags the expected long runners and one gap; negative: thin coverage raises nothing); overlap test (a brief's concept shares no sentence with any competitor ad copy); e2e: Add ad, re-check, brief visible; axe clean |
| T074 | Ad drafts and media generator slot | frontend (+ ai) | T035, T027 | 03, 04, 05, 08 | `ad_drafts`, `ad_draft_items`, `ad_assets`, install-level `media_generator`; New draft on Creatives and from `creative_brief` Actions; Claude copy variants (3–5 each of primary text, headline, description); uploads; assemble (visual, copy, URL, UTM, ad set, placement, paused); pre-score 0–100 with basis and critique ("not enough history" under 20 matched past ads); `MediaGenerator` kinds `none` (default), `mcp`, `api` with mock generators, per-client monthly cap, prompt checks, AI-generated marking and person acceptance; Google RSA CSV export | e2e: with kind `none` no Generate control appears; with a mock `mcp` and a mock `api` generator, Generate returns candidates, counts against the cap and marks assets AI-generated; pre-score test shows "not enough history" for a client with under 20 matched past ads; axe clean |
| T075 | Launch ads on Meta | backend | T074, T054 | 03, 05, 06 | `launch_ads` proposal type (executor `meta_mcp`, batch of 1–50 ads); Meta adapter `createAds` (asset upload, creative, ad created paused, re-read, activate) with idempotency keys per draft item; batch stops on first failure and reports which ads went live; measurement after 14 days on matched orders; mock Meta write routes | e2e on mocks: brief → draft with uploaded image and 3 copy variants → approve → mock Meta log shows creatives and ads created paused, then activated → measurement completes with the time-travel clock; test: a batch with one failing ad stops and reports the exact ads that went live |

**M5b gate**: all tests; `pnpm eval` 100 % fake including skills and `competitor_ads`; e2e for Skills, Competitor ads and ad drafts to launch; screenshots `test-results/screens/M5b/`.

## M6 — Finish

| ID | Title | Agent | Depends | Read | Delivers | Gate |
| --- | --- | --- | --- | --- | --- | --- |
| T060 | Full regression and visual pass | qa | all | 09 | Full e2e, axe, visual pass of all 10 screens plus the M5b screens (Skills, skill report, Competitor ads, ad drafts) vs `direction.md` (content and numbers vs `04` and the pinned demo numbers); fix list resolved | all green; screenshots `test-results/screens/final/` |
| T061 | Operator docs | backend | all | all | `docs/HANDOVER.md`, `docs/operator-guide.md` (add client, connect Shopify/Google/Meta/WhatsApp/CiteLadder for real, rotate tokens, restore backup), `docs/known-limits.md` | reviewer approves docs |

## M7 — Marketplaces

Adds Amazon, Flipkart and quick commerce (Blinkit, Zepto, Instamart; Myntra and Nykaa by report) as sales channels with their own fees and ads next to the Shopify store, each integrated as deep as its data access allows: Amazon full (Selling Partner API, Amazon Ads API with approved writes), Flipkart partial (Seller API reads, ad reports uploaded), the rest by uploaded portal reports (analysis only). Approval-first Actions, the warehouse, agents and measurement stay as they are. The specs gain: `orders.channel`, `product_channel_map`, `listings`, `marketplace_fees`, `report_imports`, ad platforms `amazon_ads` and `flipkart_ads` and views split by channel (`02`); a `marketplace_ads` check (daily 06:30: search terms with spend and no sales over 14 days, ACoS above break-even after fees, ads on products under 7 days of stock cover, budget-capped campaigns well under break-even), a stock cover check, per-channel profit by product and a listing audit (`03`); adapters `amazonSp`, `amazonAds`, `flipkartSeller`, `reportImport` (`05`); a Marketplaces screen and a channel filter (`04`); mock routes and demo channel sales (about 35 % Amazon, 10 % Flipkart, 5 % quick commerce) with planted scenarios (`06`); no marketplace buyer personal data stored, Amazon restricted data never requested (`08`). Marketplace ad sales are labelled "attributed by the marketplace" and never mixed with matched Shopify orders.

Open questions use these defaults: build all listed channels; no licensed quick-commerce data provider; Amazon listing content changes stay manual. Prerequisites for Cube27 (approvals take time): Amazon SP-API developer registration and app, Amazon Ads API access, per-client Amazon authorisation, Flipkart self-access keys and quick-commerce portal access.

| ID | Title | Agent | Depends | Read | Delivers | Gate |
| --- | --- | --- | --- | --- | --- | --- |
| T080 | Channel data model | data | T012, T011 | 02, 06, 08 | `orders.channel` (existing rows `shopify`), `product_channel_map` (SKU ↔ ASIN, FSN or platform SKU; `confirmed`, `suggested`, `unmatched`), `listings`, `marketplace_fees`, `report_imports`; ad platforms `amazon_ads`, `flipkart_ads` and `platform` on search terms; `v_product_margin` and `v_home_kpis` split by channel, new `v_channel_mix`, `v_stock_cover`; demo channel sales and the planted scenarios | view tests on a fixture DB (margin per channel after fees, the planted loss-making Amazon product); demo channel shares; isolation test (agent role cannot read another client's marketplace tables) |
| T081 | Amazon Selling Partner ingestion | backend | T080 | 05, 06, 02, 08 | `amazonSp` adapter (orders, order items without buyer data, inventory, listings, fees and settlements, catalog; no writes), ingestion jobs, mock SP-API routes with real field names, connection kind `amazon_sp` | contract tests against the mock SP-API; ingest test fills orders, listings and fees for the demo client with no buyer personal data |
| T082 | Amazon Ads and `marketplace_ads` check | backend + ai | T081 | 03, 05, 06 | `amazonAds` adapter (campaign, keyword, target, search-term and product reports; approved bid, budget, negative and pause writes with a state re-check), executor `amazon_ads`, `marketplace_ads` check with positive and negative scenarios, mock Ads API, connection kind `amazon_ads` | `pnpm eval` FakeRuntime = 100 % on `marketplace_ads` (raises the expected Actions on the planted scenarios); e2e job test: approving a negative-keyword Action changes the mock Amazon Ads account |
| T083 | Flipkart and report import | backend + data | T080 | 02, 05, 06 | `flipkartSeller` adapter (seller-fulfilled orders, listings, stock, price; no writes), `reportImport` with one zod-checked parser per report format (Flipkart ads, Blinkit, Zepto, Instamart, Myntra, Nykaa) and sample files, idempotent by channel, report type and period; connection kinds `flipkart_seller`, `report_upload` | contract tests against the mock Flipkart API; a malformed report is rejected whole with reasons; re-uploading a period replaces it without duplicates |
| T084 | Channel checks and skills | ai | T082, T083 | 03 | `profit_by_product` per channel after fees and ads (pause or reprice per channel), `feed_audit` becomes a listing audit (price parity, missing or inactive listings, stock mismatch, content gaps), stock cover check, `budget_anomalies` on Amazon spend and ACoS, Keyword audit and Search-term waste read Amazon terms, new channel mix skill | `pnpm eval` FakeRuntime = 100 % including the new and changed scenarios; test: revenue truth never mixes marketplace-attributed sales with matched Shopify orders |
| T085 | Marketplaces screen | frontend | T084, T030 | 04 | `/c/[client]/marketplaces` (per-channel cards: sales, fees, ad spend, margin after fees and ads, stock-outs, last data date; tabs Products by channel, Ads, Listing health, Imports), upload page with rows rejected and missing periods, channel filter on Home, Products and Revenue truth, Connections shows each channel's level and last data date | e2e on the demo client: Products shows margin per channel and the planted loss-making Amazon product; upload of a malformed report shows the reasons; axe clean |

**M7 gate**: all tests; `pnpm eval` 100 % fake including `marketplace_ads`; e2e for the Marketplaces screen and channel filters; the acceptance in T080–T085 passes on the demo client.

## PR plan

One PR per row, in order; a PR starts when the PRs it depends on are merged. Up to 3 PRs in flight when their files don't overlap. Target **400 to 1,500 changed lines** of hand-written code per PR (lockfiles, generated files, fixtures and snapshots excluded). If a PR turns out far outside that, split or merge along task boundaries and record it in `docs/decisions.md`. When a PR mixes agents, the builder reads both agent files.

| PR | Branch | Tasks | Builder | Depends |
| --- | --- | --- | --- | --- |
| PR-01 | `pr/01-foundation` | T001, T002 | infra | — |
| PR-02 | `pr/02-db-core` | T003, T004 | data (+ backend) | PR-01 |
| PR-03 | `pr/03-ui-package` | T005 | frontend | PR-01 |
| PR-04 | `pr/04-mock-apis` | T010 part 1: core, Shopify, GA4, CiteLadder | data | PR-01 |
| PR-04b | `pr/04b-mock-ads-apis` | T010 part 2: Google Ads, Meta, WhatsApp | data | PR-04 |
| PR-05 | `pr/05-demo-data-views` | T012 (T011 moved to PR-05b) | data | PR-02 |
| PR-05b | `pr/05b-demo-generator` | T011 | data | PR-04b |
| PR-06 | `pr/06-ingest-worker` | T013 (T014, T015 moved to PR-06b) | data | PR-05, PR-05b |
| PR-06b | `pr/06b-worker-matching` | T014, T015 | backend (+ qa) | PR-06 |
| PR-07 | `pr/07-mcp-servers` | T020, T021 | ai | PR-05 |
| PR-08 | `pr/08-runtime` | T022, T023 | ai | PR-07 |
| PR-09 | `pr/09-checks-a` | T024: revenue_truth, profit_by_product, feed_audit, paid_vs_ai_answers, creative_fatigue | ai | PR-08 |
| PR-10 | `pr/10-checks-b` | T024: customer_voice_copy, lifecycle_gaps, budget_anomalies, incrementality_plan; eval at 100 % | ai | PR-09 |
| PR-11 | `pr/11-agent-runs-meta` | T025, T026 | backend | PR-06b, PR-10 |
| PR-12 | `pr/12-execution-eval` | T027, T028 | backend (+ ai) | PR-11 |
| PR-13 | `pr/13-shell-admin` | T030 | frontend | PR-02, PR-03 |
| PR-14 | `pr/14-home-revenue` | T031, T033 | frontend | PR-13, PR-11 |
| PR-15 | `pr/15-actions` | T032 | frontend | PR-13, PR-12 |
| PR-16 | `pr/16-products-creatives` | T034, T035 | frontend | PR-14 |
| PR-17 | `pr/17-connections-agents` | T036 | frontend | PR-13, PR-11 |
| PR-18 | `pr/18-engine-profiles` | T040 | infra | PR-01 |
| PR-19 | `pr/19-listmonk-chatwoot` | T041, T042 | backend | PR-18, PR-06b |
| PR-20 | `pr/20-twenty-postiz` | T043, T045 | backend | PR-18, PR-06b |
| PR-21 | `pr/21-n8n-flows` | T044 | backend | PR-19, PR-20 |
| PR-22 | `pr/22-campaigns` | T046 | frontend | PR-19, PR-20, PR-13 |
| PR-23 | `pr/23-flows-contacts` | T047, T048 | frontend | PR-21, PR-13 |
| PR-24 | `pr/24-prod-compose-install` | T050, T051 | infra | PR-18 |
| PR-25 | `pr/25-airbyte-backups` | T052, T053 | infra (+ data) | PR-24 |
| PR-26 | `pr/26-security-nightly` | T054, T055 | backend (+ infra) | PR-24, PR-12, PR-20 |
| PR-29 | `pr/29-skills-runtime` | T070 | ai (+ backend) | PR-12, PR-26 |
| PR-30 | `pr/30-skills-screen` | T071 | frontend (+ ai) | PR-29, PR-13 |
| PR-31 | `pr/31-competitor-data` | T072 | data (+ backend) | PR-05, PR-04, PR-26 |
| PR-32 | `pr/32-competitor-check-screen` | T073 | ai + frontend | PR-31, PR-10, PR-13 |
| PR-33 | `pr/33-ad-drafts` | T074 | frontend (+ ai) | PR-16, PR-12, PR-26 |
| PR-34 | `pr/34-launch-ads` | T075 | backend | PR-33, PR-26 |
| PR-27 | `pr/27-regression-visual` | T060 | qa | all above, PR-34 |
| PR-28 | `pr/28-handover-docs` | T061 | backend | PR-27, PR-34 |
| MP-1 | `pr/mp-1-channel-data` | T080 | data | PR-28 |
| MP-2 | `pr/mp-2-amazon-sp` | T081 | backend | MP-1 |
| MP-3 | `pr/mp-3-amazon-ads` | T082 | backend + ai | MP-2 |
| MP-4 | `pr/mp-4-flipkart-reports` | T083 | backend (+ data) | MP-1 |
| MP-5 | `pr/mp-5-channel-checks` | T084 | ai | MP-3, MP-4 |
| MP-6 | `pr/mp-6-marketplaces-screen` | T085 | frontend | MP-5 |

Milestone gates run after the last PR of each milestone (M0: PR-03, M1: PR-06b, M2: PR-12, M3: PR-17, M4: PR-23, M5: PR-26, M5b: PR-34, M6: PR-28, M7: MP-6). A fix found by a milestone gate goes in its own PR, sized by the same rule (batch small fixes together).

## Final acceptance (all must pass)

1. `pnpm lint && pnpm typecheck && pnpm test && pnpm test:e2e && pnpm eval` green; CI green on `main`.
2. Fresh Ubuntu 24.04 container: `INSTALL_TEST_ENGINES=mail,flows,crm,wa,social,bi deploy/test/install-in-container.sh --non-interactive` (as the nightly workflow; runs `deploy/install.sh --non-interactive --config <generated install.env>`) → all services healthy → Console reachable (dev auth in CI) → demo client screens render.
3. Demo client: 12 Actions raised by the 9 checks; approving the revenue-truth Action changes the mock Meta budget; measurement completes with the time-travel clock.
4. Every screen shows the content in `docs/04-console-ui.md` (columns, labels, pinned demo numbers) in the design defined by `docs/design/direction.md`.
5. M5b on the demo client: a Keyword audit skill run raises an Action in To review naming the skill; the `competitor_ads` check flags the demo long runners and one gap; a brief → draft → approved `launch_ads` batch creates ads paused then active in the mock Meta log and is measured.
6. `docs/HANDOVER.md`, `docs/operator-guide.md`, `docs/known-limits.md`, `docs/eval-report.md`, `docs/decisions.md` complete.
