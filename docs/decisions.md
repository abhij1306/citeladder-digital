# Decisions

Current decisions only, one line each. Detailed rules live in the numbered docs, the code and its tests; superseded and build-process rows were removed on 2026-12-05 (full history: `git log -p docs/decisions.md`). Append new rows at the bottom.

| Date | Decision | Why | Reverse by |
| --- | --- | --- | --- |
| 2026-12-04 | Internal tool only: no client logins; every site behind Cloudflare Access | Owner decision | Add client auth |
| 2026-12-04 | External platforms are configured after handover; tests, eval, e2e and the demo client use the test mock server only | Build without real accounts | — |
| 2026-12-04 | End state is the repo plus `deploy/install.sh` | Owner decision | Add a deploy job |
| 2026-12-04 | Repository is public: no secrets, tokens or real customer data in any commit | Public repo | — |
| 2026-12-04 | One PR per plan row, squash-merged on green CI; branch protection (required `checks`, squash, auto-delete) is set by the owner | Reviewable slices; settings writes are not scriptable here | Change repo settings |
| 2026-12-04 | No comments in code and no `useEffect` (one shared `useLayoutEffect` in `packages/ui`), enforced by `pnpm check:policy` | Owner code rules | Edit `scripts/check-policy.mjs` |
| 2026-12-04 | Scripts run TypeScript directly with Node 22 type stripping (no tsx, no build step); TypeScript pinned to 6.0.x | Fewer tools | Add a build step |
| 2026-12-04 | `pnpm gate <id>` runs the plan's Gate cell when it is one backticked command; prose gates need a command in `scripts/gates.json` | Gates stay in one table | — |
| 2026-12-04 | Jobs and schedules in `services/worker` (BullMQ); n8n only for customer flows; schedules run in `Asia/Kolkata` for every client | Testable TypeScript; client zones are for display and periods | Move schedules to n8n; pass client zones |
| 2026-12-04 | One UI: daily work in the Console; engine UIs only by deep link (no iframes); Metabase internal only; no self-hosted PostHog | Single place to work | — |
| 2026-12-04 | Client is the data fiduciary, Cube27 the processor; agents see only hashed `contact_key` | `docs/08-security.md` | — |
| 2026-12-04 | Postgres 16 + Drizzle (`postgres.js`); core migrations in `packages/db/migrations`; clean tables defined once (`cleanTables`) and applied per client from the `c_template` DDL | One schema source | — |
| 2026-12-04 | Creating a client creates `raw_<client>`, `c_<client>`, role `agent_ro_<client>` and default checks; archiving sets inactive and disables checks, deleting nothing | Isolation; reversible archive | Manual offboarding |
| 2026-12-04 | Views are SQL files in `packages/db/views/`, recreated on every apply; counted orders exclude cancelled, refunded and voided; period views take client-local dates with an exclusive end | One rule for every screen | — |
| 2026-12-04 | Over-claimed orders are an estimate (claims minus orders that landed from paid platforms), labelled "Over-claimed (estimate)" | Platforms report aggregates, not order ids | — |
| 2026-12-04 | Raw contract is Airbyte Destinations V2 raw tables; `INGEST_MODE` `fixture` (demo seed only) or `airbyte` | Same shape in tests and production | — |
| 2026-12-04 | Check defaults (IST cron, thresholds, budgets) live in `CHECK_DEFAULTS`; `defaults.json` must match; instructions render with `thresholdsFor` | One source for new clients | — |
| 2026-12-04 | Action `proposal` is a zod discriminated union with per-type executors; evidence a union on `source`; references use `platform:id` | Exhaustive validation | — |
| 2026-12-04 | Agents reach MCP servers with a per-run HMAC token (`MCP_RUN_TOKEN_SECRET`); the client comes only from the token | Isolation without per-agent credentials | — |
| 2026-12-04 | warehouse-mcp runs each query read-only as `agent_ro_<client>` with a 30 s timeout and a 5,000-row cap; `set_config` revoked from `PUBLIC` | Agents cannot leave their schema | — |
| 2026-12-04 | Production runtime is Claude Managed Agents (`ManagedAgentsRuntime`); `AgentSdkRuntime` not built (`AGENT_RUNTIME=sdk` refused); FakeRuntime in CI; list-cost cap per session | Managed Agents covers the contract | Build `AgentSdkRuntime` |
| 2026-12-04 | Fake eval also checks that evidence matches real tool results and measurement queries run; the eval report is assembled by hand from stdout | Keeps scripted scenarios honest | — |
| 2026-12-04 | Adapter writes re-read state first and return `applied`, `unchanged`, `drifted` or `refused`; idempotency keys `action:<id>:<step>`; nothing is undone without a new approved Action | Approval means the state the marketer saw | — |
| 2026-12-04 | Consent: newest wins across writers; WhatsApp and email sends need stored consent; messaging Actions execute only within 90 minutes of `send_at` | Consent at delivery time | — |
| 2026-12-04 | Engine pins in `deploy/versions.env`; one container per client (Listmonk list and n8n tag `client:<slug>`, Twenty workspace, Chatwoot account, Postiz organisation) | Client isolation inside shared engines | — |
| 2026-12-04 | Console auth: `AUTH_MODE` `access` (default, Cloudflare Access JWT) or `dev`; admin writes need same-host JSON | Fail closed | — |
| 2026-12-04 | Screens show the last complete month in the client time zone (`?period=YYYY-MM`); Creatives shows 7 weekly bars | Numbers agree across screens | — |
| 2026-12-04 | Execution: a 5-minute `actions_sweep` per client queues `execute_action` and `measure_action`; manual executors complete on the next sync or the marketer's Done; three failed attempts fail the Action | One loop for every executor | — |
| 2026-12-04 | Measurement: `verified` when the metric moves the good way by `LIMITS.measureMinChangePct` (5 %) over equal windows; a guardrail breach raises one revert Action | Measured on matched orders, not platform claims | Change the limit |
| 2026-12-04 | Platform and engine tokens sealed in `core.secrets` (AES-256-GCM, key from `APP_ENCRYPTION_KEY`); secrets reach only the services that use them; 90-day rotation flag in data and CLI | Least privilege | — |
| 2026-12-04 | Per-engine Postgres logins; Metabase reads as read-only `warehouse_reader`; Temporal has its own login | Least privilege | — |
| 2026-12-04 | CI has a full-history gitleaks scan; nightly workflow builds images and runs `install.sh` in a fresh Ubuntu container with all six engines | Catch secrets and install drift | — |
| 2026-12-04 | Caddy serves plain HTTP behind Cloudflare Tunnel; `uninstall.sh --purge` deletes only a marked install directory | TLS ends at Cloudflare; safe purge | — |
| 2026-12-04 | Backups: nightly `pg_dumpall` plus volumes to S3-compatible storage, weekly restore test; Uptime Kuma at `status.<domain>`; `.env` is kept in the password manager, not in backups | Recoverable host | — |
| 2026-12-04 | Competitor ads: manual capture first; Meta `ads_archive` for EU-reaching ads; licensed provider stays a stub; no scraping of platform sites | Meta's API skips Indian commercial ads | Enable a provider adapter |
| 2026-12-04 | Competitor and ad assets are private objects in the backup bucket, served only through an authenticated Console route | Assets are references, never reused | — |
| 2026-12-04 | Skills are folders, never write to platforms, raise Actions like checks; daily skill cap per client (default ₹1,500, USD to INR at `INR_PER_USD` 90) | One approval path; bounded spend | Change the cap |
| 2026-12-04 | `competitor_ads` is the tenth check (Mon 07:00); its brief is not among the 12 demo Actions | Demo numbers stay pinned | — |
| 2026-12-04 | Ad visuals are uploaded by people; `MediaGenerator` ships as `none`; only a person starts a generation, assets need acceptance, the credential is sealed and worker-only | Owner ruling; paid credits and brand risk | Set kind `mcp` or `api` with a cap |
| 2026-12-04 | Ad copy and prompts run through `AgentRuntime.runWriter` (no tools, 20,000 tokens, 100 s, audited) | One runtime and audit trail | — |
| 2026-12-04 | New ads launch on Meta only, image ads, created paused then activated, stop at the first refusal; `launch_ads` is created only by a person; Google RSA exports as CSV | Google writes need developer-token access | Add a Google executor |
| 2026-12-04 | Pre-score uses the client's past ads with matched orders; under 20 shows "not enough history" | No score without a basis | Extend `preScore` |
| 2026-12-04 | Console engine writes run as worker jobs, so engine tokens stay worker-only | Least privilege | — |
| 2026-12-05 | Platform MCP gateway (`services/platform-mcp`) serves Google Ads, Meta, GA4 and CiteLadder reads; per-client accounts from `client-settings.env`, tokens from `core.secrets`; no mock fallback in production | Agents read real platforms per client | — |
| 2026-12-05 | Shopify webhooks pass an HMAC gate in the worker (`SHOPIFY_CLIENT_SECRET_<SLUG>`) before n8n | Unsigned webhooks refused | — |
| 2026-12-05 | Per-client worker settings stay in `.env` and are copied to `client-settings.env`, loaded only by the worker | One place to edit | — |
| 2026-12-05 | Data writers: `check_connections`, `pull_citeladder`, `attribute_flows` (offer code or UTM within 7 days of a send), `update_segments` (warehouse-field rules), `pull_competitor_ads` (daily) | Screens show measured values | — |
| 2026-12-05 | Owner ruling: font weights 400 and 500 only; page titles in Instrument Sans 400; Geist for UI and figures | Screenshot review | Owner only |
| 2026-12-05 | Mockups fixed content only; the mockup HTML, direction screenshots and committed screens were removed; content is in `docs/04-console-ui.md` and pinned by tests; e2e screenshots go to ignored `test-results/screens/` | Owner request | — |
| 2026-12-05 | Design-head owner rulings override the CiteLadder DS README; floating sidebar, `ink-secondary`, dark greys and dark primary fill are proposed, needs owner (`HANDOVER.md`) | Owner rulings win | Owner review |
| 2026-12-05 | A figure with no value spells the absence word; agent prose writes `41%` (normalised by `tidyPercents`) | One formatter per type | — |
| 2026-12-05 | Mock server is test-only: a dev dependency everywhere, checked by `scripts/runtime-deps.test.ts`; unused mock routes (WhatsApp Cloud, most Shopify) removed | Production never imports mocks | — |
| 2026-12-05 | CI runs parallel jobs (`security`, `static`, `unit`, `eval`, `e2e`, `deploy-lint`) after `detect`; `checks` is the required aggregate | Faster CI with the same required check | Merge jobs |
| 2026-12-05 | Live eval: ad writers pass live (prompt limit told to the model); checks and skills need public MCP URLs and were not run live | No inbound route from the build session | Run with a tunnel (`eval-report.md`) |
| 2026-12-05 | Docs trimmed to current content; `docs/11-additions.md` merged into `00`, `02`, `03`, `04`, `05`; marketplaces added as M7 (T080–T085, MP-1 to MP-6) with defaults: all listed channels, no licensed quick-commerce provider, Amazon listing content stays manual | Owner request; proposal defaults for open questions | Edit `docs/10-plan.md` M7 |
