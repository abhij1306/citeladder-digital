# Handover

CiteLadder Digital as handed over on 2026-12-05: what was built, how to install it, first steps, the choices that still need the owner, and what to switch from mocks to real accounts.

Related pages:

- [`operator-guide.md`](operator-guide.md): day-to-day runbook (add a client, connect real accounts, rotate tokens, restore a backup).
- [`known-limits.md`](known-limits.md): deferred work, gaps and limits in full.
- [`decisions.md`](decisions.md): current decisions, with how to reverse each.
- [`progress.md`](progress.md): one row per PR.
- [`eval-report.md`](eval-report.md): agent evaluation (FakeRuntime 100 %; ad writers pass live; checks and skills not yet run live).
- [`10-plan.md`](10-plan.md): the milestone plan, M7 Marketplaces included (built).

## 1. What was built

An internal Console where agency marketers see each client's marketing in one place. AI agents look for optimisation opportunities across channels and raise Actions, which a marketer approves before anything changes. No client ever logs in, and every site sits behind Cloudflare Access.

| Part | Where | What it does |
| --- | --- | --- |
| Console | `apps/console` (Next.js, shadcn/ui on Radix, Tailwind) | Client switcher and the screens Home, Actions, Action detail, Revenue truth, Products, Creatives (with ad drafts), Campaigns, Flows, Contacts and segments, Skills, Competitor ads, Connections and agents, plus an Admin page (clients, users, audit log) |
| Worker | `services/worker` (BullMQ on Redis) | Ingestion, refresh, order matching, engine pulls, agent and skill runs, execution of approved Actions, measurement, competitor ads, ad copy and launches. Schedules run in Asia/Kolkata |
| Actions MCP | `services/actions-mcp` | The only write path for agents. It validates every Action against the rules in `docs/03-ai-layer.md` |
| Warehouse MCP | `services/warehouse-mcp` | Read-only SQL for agents, one client schema per session (`agent_ro_<client>`) |
| Platform MCP gateway | `services/platform-mcp` | Read-only Google Ads, Meta Ads, GA4 and CiteLadder tools for agents. The client comes from the run token; accounts and tokens are per client |
| Data | `packages/db` (Postgres 16, Drizzle) | `core` schema, plus `raw_<client>` and `c_<client>` schemas for each client. Platform and engine tokens are sealed in `core.secrets` (AES-256-GCM; the worker and, for platform read tokens only, the platform MCP gateway) |
| AI layer | `packages/agents`, `packages/agent-runtime` | 10 checks (the 9 in `03` plus `competitor_ads`) and 6 skills, behind `AgentRuntime` (managed, or FakeRuntime in CI) |
| Adapters | `packages/adapters` | Listmonk, Chatwoot, Twenty, n8n, Postiz and Meta Ads (budget, pause, ad launch), Meta Ad Library, the media generator, the asset store. Google Ads, GA4 and CiteLadder are read through MCP |
| Engines | `deploy/compose.apps.yaml` | Twenty, Listmonk, Chatwoot, Postiz, n8n and Metabase, run unmodified. Airbyte runs on the data host |
| Mocks (tests and demo only) | `mocks/server`, `mocks/fixtures` | Test server for Meta (Marketing API and Ad Library), Google Ads, GA4, CiteLadder, the platform MCP tools, the media generator and the n8n flow run. The generator builds the demo client `demo_home_textiles`. Production code cannot import it (dev dependency, checked by `scripts/runtime-deps.test.ts`) |
| Install | `deploy/` | `install.sh`, `upgrade.sh`, `uninstall.sh`, nightly backups with a weekly restore test, Uptime Kuma, Caddy, Cloudflare Tunnel, Airbyte |

Quality at handover: CI green on `main` (parallel jobs behind the required `checks`): lint, typecheck, `check:policy`, 1,008 unit and integration tests passing (2 skipped: `@live`, the n8n flow run), 81 Playwright tests with axe in light and dark, `pnpm eval` 34/34 on FakeRuntime. The nightly workflow builds every image and runs `install.sh` with all six engines in a fresh Ubuntu container. Final acceptance passed on 2026-12-05.

## 2. Install

Hosts and sizes are in `docs/07-infra-and-install.md`. The apps host needs 8 vCPU / 32 GB / 200 GB on Ubuntu 24.04. A separate data host (4 vCPU / 8 GB) runs Airbyte. With `--single-host`, one host needs 12 vCPU / 48 GB.

1. Cloudflare: create a tunnel and the Access applications as described in `deploy/cloudflared/README.md`. Keep the tunnel token, the team domain and the Console application's AUD tag.
2. On the apps host, from a checkout of this repository:

   ```sh
   cp deploy/install.env.example /root/install.env   # fill it in; never commit it
   sudo deploy/install.sh --non-interactive --config /root/install.env
   # or interactively: sudo deploy/install.sh
   ```

   The script is idempotent. It installs Docker when missing, writes `/opt/citeladder-digital/.env` (mode 600) with generated secrets, builds and starts the stack, runs migrations, bootstraps the engines, seals tokens, provisions Uptime Kuma and installs the backup timers. Options: `--engines mail,flows,crm,wa,social,bi`, `--with-airbyte` and `--single-host`.
3. **Keep a copy of `/opt/citeladder-digital/.env` in your password manager.** It is not part of the nightly backup set. Without `APP_ENCRYPTION_KEY` the sealed tokens cannot be read, without `CREATOR_CONTACT_KEY` creators' contact details cannot, and a different `CONTACT_KEY_SECRET` changes every `contact_key`.
4. Upgrades: `git pull && sudo deploy/upgrade.sh`. The script backs up, pulls, builds, migrates and checks health, and rolls back if anything fails.

## 3. First steps after install

Do these in order. The details for each step are in `operator-guide.md`.

1. **First admin.** `db:migrate` creates the Console admin from `ADMIN_EMAIL` on every start. Open `https://console.<domain>` with that address (Access must allow it). Then use Admin → Invite a user for each marketer and admin.
2. **Trigger the nightly workflow once by hand** on GitHub: Actions → nightly → Run workflow, or `gh workflow run nightly`. It confirms that images build and `install.sh` passes on the current `main` before the first scheduled run at 20:30 UTC (02:00 IST).
3. **Turn on the real agent runtime.** Set `ANTHROPIC_API_KEY` in `.env` and re-run `sudo deploy/install.sh`. `apps.sh up` alone keeps the `AGENT_RUNTIME=fake` written by an install without a key. The re-run switches to `managed`, and with a tunnel it points `ACTIONS_MCP_URL`, `WAREHOUSE_MCP_URL` and `PLATFORM_MCP_URL` at `https://mcp.<domain>/...`. Then run the live eval for checks and skills once (see `eval-report.md`); only the ad writers have run live so far.
4. **Add each client** in Admin → Add a client, then bootstrap that client's engine containers (operator guide, "Add a client"). Client ids are lowercase letters, digits and underscores (2 to 32 characters) in both the Console and the engine bootstrap.
5. **Connect real accounts** for each client: Shopify, Google Ads and Meta in the Console (operator guide; request the platform approvals listed there early); Meta writes, WhatsApp through Chatwoot, GA4 and CiteLadder through MCP; Instagram and Pinterest in Postiz. Record each one in Connections → Add connection.
6. **Install-level and per-client settings** in `/opt/citeladder-digital/.env`, applied with `sudo deploy/apps.sh up`, or with `sudo deploy/upgrade.sh` for tokens. `apps.sh` copies the per-client settings (`META_AD_ACCOUNT_<SLUG>`, `META_PAGE_ID_<SLUG>`, `N8N_FLOW_*_<SLUG>`, `CHATWOOT_ACCOUNT_ID_<SLUG>`) to `client-settings.env`, which only the worker loads:

   | Setting | Needed for | Default |
   | --- | --- | --- |
   | `META_ACCESS_TOKEN_<SLUG>`, `META_AD_ACCOUNT_<SLUG>`, `META_PAGE_ID_<SLUG>` (not needed for an account connected in the Console) | Approved Meta Actions (budget, pause, retire) and `launch_ads`. A launch is refused without the page id | unset: Meta writes refused |
   | `META_GRAPH_BASE_URL` | Meta writes and the Ad Library. Set it to `https://graph.facebook.com/v27.0` | unset: Meta writes and the Ad Library are off |
   | `META_AD_LIBRARY_TOKEN`, `META_AD_LIBRARY_COUNTRIES` | Competitor ads from the Meta Ad Library. The token comes from an identity-verified Meta app | off |
   | `SEARCHAPI_API_KEY` (or Admin, Service keys in the Console), `SEARCHAPI_COUNTRY`, `SEARCHAPI_ENABLED` | Competitor ads that run in one country, such as India, from SearchApi (paid). Replaces the Meta Ad Library feed while set. Read the terms note in the operator guide first | off, country `IN` |
   | `N8N_FLOW_SETTINGS_<SLUG>`, `N8N_FLOW_CREDENTIALS_<SLUG>` | Approved `create_flow` Actions (JSON: the n8n flow settings, and the n8n credential ids for shopify, chatwoot, listmonk and meta) | unset: refused |
   | `INR_PER_USD` | Turns skill-run cost into paise for the per-client daily skill cap | 90 |
   | `ASSET_S3_ACCESS_KEY_ID`, `ASSET_S3_SECRET_ACCESS_KEY` | Competitor-ad and ad-draft assets in the backup bucket under `<BACKUP_S3_PREFIX>-assets/`, with a key scoped to that prefix | local volume `competitor-assets` |
   | Media generator | Generate visuals on ad drafts. For Runway videos, use Admin, Service keys in the Console. For another generator, pipe the credential into `sudo deploy/apps.sh exec worker node src/bin/media-generator.ts set '<json>' --token-stdin` (`show`, `off`, `token` to rotate). The credential is sealed in `core.secrets` only; do not put it in `.env` | `none` (Upload only) |
   | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM` | Alerts and the daily summary by email | unset: not sent, and each message says so |
   | `ALERT_WHATSAPP_PHONE_ID`, sealed `WHATSAPP_ALERTS_TOKEN` | Alerts and the daily summary on WhatsApp, through an approved template (`operator-guide.md`) | unset: not sent |
   | `SHOPIFY_CLIENT_SECRET_<SLUG>` | Flow webhooks: the Shopify app's client secret, which signs webhooks. Without it every webhook for that client is refused | unset: webhooks refused |
   | Google Ads (not needed for an account connected in the Console): `GOOGLE_ADS_CLIENT_ID`, `GOOGLE_ADS_CLIENT_SECRET`, per client `GOOGLE_ADS_CUSTOMER_ID_<SLUG>` and `GOOGLE_ADS_REFRESH_TOKEN_<SLUG>`. GA4: `GA4_CLIENT_ID`, `GA4_CLIENT_SECRET`, `GA4_PROPERTY_ID_<SLUG>`, `GA4_REFRESH_TOKEN_<SLUG>`. CiteLadder: `CITELADDER_API_BASE`, `CITELADDER_API_TOKEN`, `CITELADDER_PROJECT_ID_<SLUG>` | Platform reads by agents through the gateway (Meta uses the Meta row above) | unset: that platform's tools answer "not connected" for the client |
   | `INGEST_MODE=airbyte` and `AIRBYTE_*` | Real ingestion (`deploy/airbyte/README.md`) | `fixture` |
   | `EXTRA_CA_FILE` | Image builds behind a TLS-intercepting proxy. Keep the CA file inside the checkout: a path outside it only works if compose is allowed to read that path at build time | empty |

   Tokens reach the worker through `core.secrets`. The worker receives `META_GRAPH_BASE_URL` from `.env` and the per-client values through `client-settings.env` (fixed after handover; `operator-guide.md`, "Per-client settings"). Approve one Action per channel on a test account to confirm the values.
7. **Backups.** Set the `BACKUP_S3_*` values and a `SLACK_WEBHOOK_URL`. Check the next morning that `citeladder-backup.timer` ran (`systemctl list-timers 'citeladder-*'`), and after the first Sunday that the restore test passed.

## 4. Needs owner

Visible design or product choices recorded as "proposed, needs owner". Each works today as described; the suggested option is what the build would do next.

### Numbers that differ from the mockups

"Mockup" means the former design reference (removed); shipped numbers are pinned by tests.

| # | Item | Where | Suggested |
| --- | --- | --- | --- |
| 1 | Products per-product units, revenue and ad spend follow the generated data. The mockup's own rows contradict Home and Revenue truth (units 257 for 402 orders, ad spend ₹1.31L vs ₹1.20L, margin card ₹2.7L vs rows ₹2.29L). Demo shows ₹2.3L margin | `/c/<client>/products`, `mocks/fixtures` (demo spec) | Accept the generated figures and correct the mockup |
| 2 | Products "AI says" shows Pause ads / Reprice from open Actions. No check gives a per-product Push or Hold | Products table | Accept, or add a per-product verdict to `profit_by_product` |
| 3 | Home and Actions estimated impact is +₹68,689 a month from 4 Actions that carry an estimate (mockup +₹82,000; row impacts +₹40,650 / +₹18,000 / +₹9,000 vs +₹38,000 / +₹24,000 / +₹9,500). Accepted and Verified gain show "not measured" until decisions exist | Home "AI found this week", Actions header | Accept (figures come from the checks), or align the check scenario impacts |
| 4 | Home "Running now" and "Segments" rows come from real rows: Abandoned checkout at ₹71,000 (Running now reads campaign revenue, not flow attribution), Welcome series instead of "New baby gift sets launch", and the demo segment names | Home | Accept |
| 5 | Revenue truth over-claim chips are +75 / +34 / 0 / +9 % with one formula, (claimed − matched) ÷ matched (mockup +38 / +43 / 0 / +8 %, which fit no single formula) | `/c/<client>/revenue`, `apps/console/lib/revenue.ts` | Accept the single formula |
| 6 | Campaigns shows 12 campaigns (mockup 14). Diwali gifting shows as Paused (mockup Ended), and Abandoned checkout uses generator numbers | `/c/<client>/campaigns` | Accept, or extend the demo spec |
| 7 | Contacts: repeat buyers 325 (mockup 1,380). AI note shows "not measured" (no segment note writer). Search is deferred because the Console holds only hashed keys | `/c/<client>/contacts` | Accept the count; build a keyed server-side search (admins) and a segment note writer |
| 8 | Creatives shows 7 weekly bars and "first and last week" click rates instead of "Last 14 days". Demo spend differs, and there are no WhatsApp or email creative cards | `/c/<client>/creatives` | Accept |
| 8a | Flow "Abandoned checkout" results: Ordered 31, Revenue ₹71K (the WhatsApp COMEBACK10 orders, credited to WhatsApp reminder by `utm_content`; the same ₹71,000 as Home "Running now"), mockup 58 and ₹1.9L with 12 Email and 5 Meta retargeting orders. No "(14%)" share. Welcome series shows 14 orders, ₹29,000 | `/c/<client>/flows/<id>` | Accept, or add CART5 email orders to the demo data |

### Layout and controls beyond the approved references

| # | Item | Where | Suggested |
| --- | --- | --- | --- |
| 9 | Floating sidebar panel (224 px inset in a 232 px column), from `direction.md` | Console shell | Keep |
| 10 | The Campaigns "Calendar view" button is dropped because the calendar card is always on the page | Campaigns | Keep it dropped |
| 11 | Home "By channel" AI answers row shows "Named in N% of answers" (mean topic mention rate of the latest CiteLadder week; the demo shows 12 %, the mockup 10 %), "not connected" without a CiteLadder pull. | Home | None |
| 12 | Agents table adds "Cost, 30 days" and a "Run now" button on each row. Agent cost is shown in USD (the model bill is in dollars) | Connections and agents | Keep. Optionally show INR using `INR_PER_USD` |
| 13 | No token rotation badge on Connections. The 90-day flag exists in the data layer and `secrets.ts list` | Connections | Add a badge per connection from `rotationDue` |
| 14 | Actions: the AI finding caption omits the runtime name, because Actions do not store it | Action detail | Accept |
| 15 | For a marketer-sent `launch_ads` Action, Action detail still shows "Confidence: Medium" and "Why the agent thinks so" | Action detail, `apps/console/lib/actions.ts` | Hide both rows for Actions a person raised |
| 16 | The competitor ad drawer is a full-height right panel | Competitor ads | Keep |
| 17 | Ad draft screens have no mockup: the layout follows `direction.md`. The pre-score uses only campaign matched return plus copy length (format, angle, offer and margin wait for tagged history) | `/c/<client>/creatives/drafts/<id>` | Owner review of the screens; extend `preScore` when ad history is tagged |
| 18 | Skills report PDF export uses the browser's print, not a generated file. Skills sits in the sidebar after Creatives and before Competitor ads | Skills | Keep |
| 19 | The Flow step card lacks the mockup's Template, Meta approval and message text (template approval is not read into the warehouse) | `/c/<client>/flows/<id>` | Read WhatsApp template status into the warehouse and show it |
| 20 | Creatives cards without an AI note leave about a third of the card empty | Creatives | Collapse the note area when empty |
| 21 | At 390 px, the Action detail title and the Home "AI found this week" titles truncate to a few words | Mobile | Wrap to two lines |
| 21a | A goal card has a verdict chip, a progress bar and a line of pace, unlike the two-row metric card | `/c/<client>/goals` | Keep. A goal needs its target and pace beside the result |

### Product and security choices

| # | Item | Where | Suggested |
| --- | --- | --- | --- |
| 22 | Every client needs `META_PAGE_ID_<SLUG>`, or launches are refused. The launch measurement window is a fixed 14 days | `launch_ads` | Keep the refusal; decide whether the window becomes per-client |

## 5. Deferred work and known limits (summary)

The full list is in [`known-limits.md`](known-limits.md). The main items:

- Checks and skills have not run against a live model (no public MCP URLs in the build); instructions are untuned. Ad writers pass live.
- The platform MCP gateway, direct pulls and the Airbyte path have run only against mock or recorded APIs. Connect one test client per platform and approve one Action per channel before real clients.
- Nothing writes segment AI notes; nothing reads AI referral visits from GA4 into `ai_referrals_daily` yet.
- Deferred features: contact search, emailing client reports, generator settings screen, job history page, per-skill on/off switch, editing a launch while in review.
- Marketplaces (Amazon, Flipkart, quick commerce) shipped as M7; the operator should start the Amazon SP-API and Ads API registrations early.

## 6. Mocks used during the build, and what to switch to

Tests and the demo use the test mock server (`docs/06-mocks-and-fixtures.md`). Switching to real accounts is configuration only.

| Mocked | Mock | Switch to real |
| --- | --- | --- |
| Shopify orders, products, customers, inventory | `/shopify/admin/...` and the demo seed | Connect the store in the Console, or Airbyte with `INGEST_MODE=airbyte` |
| Google Ads reports | `/google-ads/...`, `/mcp/google-ads` | Connect the account in the Console, or Airbyte; gateway settings `GOOGLE_ADS_*` (operator guide) |
| Meta insights, budget, pause, ad creation, audiences | `/meta/v27.0/...`, `/mcp/meta-ads` | Connect the account in the Console, or Airbyte; `META_GRAPH_BASE_URL=https://graph.facebook.com/v27.0`, per-client `META_*_<SLUG>` (also read by the gateway) |
| Meta Ad Library | `/meta/v27.0/ads_archive` (seed only) | `META_AD_LIBRARY_TOKEN` |
| WhatsApp Cloud API | Not mocked (sends go through Chatwoot) | WhatsApp Cloud inbox in each client's Chatwoot account |
| GA4 | `/ga4/...`, `/mcp/ga4` | Gateway settings `GA4_*` |
| CiteLadder | `/citeladder/...`, `/mcp/citeladder` | Gateway settings `CITELADDER_*` |
| Media generator | `/media/...` | `media-generator.ts set` with a real endpoint |
| AI model | FakeRuntime (scripted scenarios) | `ANTHROPIC_API_KEY`, `AGENT_RUNTIME=managed` |
| Engines | Real containers in dev and CI; recorded fixtures for contract tests | Already real in production |
| Demo client `demo_home_textiles` | `pnpm db:seed` (dev and CI only) | Production starts with no clients. Do not seed the demo there |

The mock server is not part of the production compose. An unset Meta setting turns that source off, and a platform the gateway has no settings for answers "not connected"; production never falls back to the mock address. Real data never mixes with mock data.
