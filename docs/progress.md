# Progress

Each builder updates its PR's row inside its own PR before merging. A new session resumes from here.

**Current milestone:** M0
**Last updated:** 2026-12-04

| PR | Tasks | Status | PR URL | Merged | Date | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| PR-01 | T001, T002 | merged | https://github.com/abhij1306/citeladder-digital/pull/3 | yes | 2026-12-04 | pnpm + Turborepo scaffold, ESLint/Prettier/Vitest/Playwright, `pnpm gate`, dev stack `core` (postgres, redis, mocks) and Hono mock server skeleton. `eval`/`test:e2e` are green placeholders until their PRs. Branch protection set by owner. |
| PR-02 | T003, T004 | merged | https://github.com/abhij1306/citeladder-digital/pull/4 | yes | 2026-12-04 | `packages/core` (domain enums, check defaults, limits, money/INR with lakh/crore, client-tz periods, Action zod + JSON Schema, AI domains, absence vocabulary, logger) and `packages/db` (Drizzle `core` schema + migration, `createClient`/`archiveClient` with schemas, `agent_ro_<client>` role, default checks, audit; idempotent seed of admin + demo client). |
| PR-03 | T005 | merged | https://github.com/abhij1306/citeladder-digital/pull/6 | yes | 2026-12-04 | `docs/design/direction.md` (BoardUI-inspired look, shell geometry, component anatomy, 10 screen layouts, screenshots); `packages/ui` theme (light/dark tokens, contrast test) and components; minimal `apps/console` with the `/ui` route; Playwright + axe e2e. `Absence` deferred to the core format PR. |
| PR-04 | T010 (core + Shopify, GA4, CiteLadder) | merged | https://github.com/abhij1306/citeladder-digital/pull/5 | yes | 2026-12-04 | Mock core: typed dataset + seed fixture, data-provider seam for the generator, scenarios (`default`, `empty`, `throttled`), per-prefix faults, write log with prefix filter, Shopify webhook emit (signed). Gate `pnpm gate T010` = `vitest run mocks/server`. Google Ads, Meta, WhatsApp split to PR-04b (decision). |
| PR-04b | T010 (Google Ads, Meta, WhatsApp) | merged | https://github.com/abhij1306/citeladder-digital/pull/7 | yes | 2026-12-04 | Google Ads GAQL `search`/`searchStream` (v26, read-only), Meta Graph v27.0 (insights, campaigns, ad sets, ads, creatives, custom audiences; budget, pause, audience and hashed-user writes), WhatsApp Cloud (templates, sends, `POST /_admin/emit/whatsapp` status webhooks). Writes in `/_admin/log`; `throttled` covers all six prefixes. Gate `pnpm gate T010`. Merged `main` into the parked WIP branch. |
| PR-05 | T012 | merged | https://github.com/abhij1306/citeladder-digital/pull/10 | yes | 2026-12-04 | `c_<client>` tables in Drizzle (`cleanTables`), DDL generated for `c_template` into `packages/db/clean/migrations` and applied per client (ledger `core.clean_migrations`) by `createClient` and `pnpm db:migrate`; views in `packages/db/views/*.sql` (`v_home_kpis`, `v_channel_summary`, `v_revenue_truth` with the over-claimed estimate, `v_product_margin`, `v_creative_health`, `v_segment_summary`, `product_returns_90d`); hashed `contact_key` CHECK. Gate `pnpm gate T012` (view tests on a fixture DB, agent-role isolation). T011 split to PR-05b (decision). |
| PR-05b | T011 | merged | https://github.com/abhij1306/citeladder-digital/pull/12 | yes | 2026-12-04 | Seeded generator `mocks/fixtures/generate.ts` (`demo-spec.ts`, `rng.ts`) for `demo_home_textiles`: 13 months of Shopify orders/products/customers (18,420), Meta and Google Ads daily metrics with creative fatigue, WhatsApp templates, GA4, CiteLadder topics; exports segments, cost sheet and engine campaigns as data. Served as mock scenario `demo` (dev compose default). Gate `pnpm gate T011` (snapshot + Nov 2026 targets from `06`). Deferred: `--scale` mode and engine demo data (decisions). |
| PR-06 | T013 | merged | https://github.com/abhij1306/citeladder-digital/pull/14 | yes | 2026-12-04 | `packages/ingest`: one `Ingestor` (shopify, ads) chosen by `INGEST_MODE`; fixture loader writes the demo client into `raw_<client>.<source>_raw__stream_<stream>` in Airbyte V2 raw shape (records rendered by `@citeladder/mocks-server/airbyte`), Airbyte client (token, sync, poll, 409 reuse, retries) tested against a fake API; readers use keyset batches and report missing tables. Gate T013: raw counts (orders 3,465, customers 18,420, ...). T014/T015 split to PR-06b. |
| PR-06b | T014, T015 | merged | https://github.com/abhij1306/citeladder-digital/pull/17 | yes | 2026-12-04 | `services/worker`: BullMQ queues `ingest`/`pipeline`, per-client schedules in client tz (re-synced every 5 min), `ingest_*` via `@citeladder/ingest`, `refresh` (raw to clean in keyset batches, missing streams reported), `match_orders` (rules from `02`, full re-match on campaign change or retry), `pull_engines` stub (demo engine data), `GET /health` on `HEALTH_PORT`, `start`; `CONTACT_KEY_SECRET` in install/upgrade/compose. T015 asserts Home, Revenue truth and Products (MRP, margin after ads, stock, returns) against the mockups: compact money convention (₹1.26L, ₹96K, ₹2.0L, −₹4,000), `ad_daily.reach` + `v_channel_summary.reach`, Instagram posts in the generator (raw orders now 3,468). Proposed, needs owner: Products units, revenue and ad spend contradict Home totals (decision). Gates T014 (13 tests), T015 (4 tests). |
| PR-07 | T020, T021 | merged | https://github.com/abhij1306/citeladder-digital/pull/13 | yes | 2026-12-04 | `packages/mcp-host` (per-run HMAC bearer token, stateless MCP SDK v2 Streamable HTTP host with `/healthz`), `services/actions-mcp` (`actions.create` with the six rules plus check match and agent-readable `{rule, reason}` rejections, `actions.list_open`), `services/warehouse-mcp` (`sql.query` as `agent_ro_<client>` in a read-only transaction, 30 s timeout, 5,000-row cap, hash masking, JSON query log; `sql.schema` with descriptions and conventions); migration revoking `set_config` from `PUBLIC` so agent roles cannot switch role. Gates `pnpm gate T020` / `pnpm gate T021`. |
| PR-08 | T022, T023 | merged | https://github.com/abhij1306/citeladder-digital/pull/16 | yes | 2026-12-04 | Mock MCP servers at `/mcp/{google-ads,meta-ads,ga4,citeladder}` in `mocks/server` (11 read-only window-total tools, capped lists); `packages/agent-runtime`: `AgentRuntime`, `FakeRuntime` (scripted MCP calls + Actions under the per-run token), `ManagedAgentsRuntime` (agent per check and tool configuration, MCP toolsets only on `always_allow`, per-run vault with `static_bearer` run tokens, session dollar cap + token-budget interrupt, list-cost reporting), `createRuntime` / `mcpServerUrls`. `MCP_RUN_TOKEN_SECRET` in install/upgrade/compose; `actions-mcp` and `warehouse-mcp` join `pnpm dev`. Gates `pnpm gate T022` / `pnpm gate T023`; `@live` smoke skipped (no key). Deferred: public HTTPS route for MCP servers to PR-11 (T025). |
| PR-13 | T030 | merged | https://github.com/abhij1306/citeladder-digital/pull/9 | yes | 2026-12-04 | App shell in the `(console)` layout (floating sidebar, client switcher with open Action counts, user menu with theme, last client cookie), CF Access JWT auth + dev user picker, `/forbidden`, `/admin` (clients add/archive, users invite/role/deactivate, audit log) with zod route handlers, loading/error/not-found states; `packages/ui` `AppShell`, `PageFrame`, `Dialog`, `Menu`, `Field`, `Absence`. Gate `pnpm gate T030` (db + auth unit tests, `e2e/shell-admin.spec.ts`); screenshots in `docs/screens/M3/`. |
| PR-18 | T040 | merged | https://github.com/abhij1306/citeladder-digital/pull/8 | yes | 2026-12-04 | Engine profiles `mail` (Listmonk), `flows` (n8n), `crm` (Twenty), `wa` (Chatwoot), `social` (Postiz + Temporal + Elasticsearch), `bi` (Metabase) on the shared pgvector Postgres 16; `deploy/engines/bootstrap.sh` (admin, API keys, per-client containers, idempotent) and `deploy/engines/check.sh` (gate T040: every profile healthy and bootstrapped twice). No profile is fixture-only. |
| PR-24 | T050, T051 | merged | https://github.com/abhij1306/citeladder-digital/pull/11 | yes | 2026-12-04 | `deploy/compose.apps.yaml` (Postgres, Redis, migrate, console/worker/MCP behind package-detected profiles, Caddy, cloudflared, six engine profiles; healthchecks and `unless-stopped` everywhere), generic `deploy/docker/node-app.Dockerfile`, `deploy/apps.sh`, `install.sh` / `upgrade.sh` / `uninstall.sh` (interactive + `--non-interactive`), Access policies in `deploy/cloudflared/README.md`. Gate T050 builds console + migrate; gate T051 installs twice, upgrades and purges in a fresh Ubuntu container with engine `mail` (all six left to T055). Worker/MCP images build once PR-06/PR-07 land. |
| PR-28b | docs | merged | https://github.com/abhij1306/citeladder-digital/pull/15 | yes | 2026-12-04 | Docs only: `docs/11-additions.md` (owner spec: skills, competitor ads, ad creation); milestone M5b with T070–T075 and PR-29 to PR-34 in `docs/10-plan.md`; PR-27/PR-28 also depend on PR-34; decisions recorded. |
| PR-29 | T070 | todo | | | | |
| PR-30 | T071 | todo | | | | |
| PR-31 | T072 | todo | | | | |
| PR-32 | T073 | todo | | | | |
| PR-33 | T074 | todo | | | | |
| PR-34 | T075 | todo | | | | |

Statuses: `todo`, `open` (PR exists), `merged`, `blocked`. Add rows as PRs open; the PR plan is in `docs/10-plan.md`.

## Blocked

None.

## Milestone gates

| Milestone | Status | Date | Notes |
| --- | --- | --- | --- |
| M0 | passed | 2026-12-04 | lint/typecheck/test green; main CI green after PR-01..PR-04b |
| M1 | passed | 2026-12-04 | lint/typecheck/check:policy/test green (33 files, 380+ tests) with Postgres and Redis; gates T011-T015 green; PR-06b CI green |
| M2 | todo | | |
| M3 | todo | | |
| M4 | todo | | |
| M5 | todo | | |
| M5b | todo | | |
| M6 | todo | | |
