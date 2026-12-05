# Known limits and deferred work

This page lists what the build leaves open as of 2026-12-05. Choices that need the owner are in [`HANDOVER.md`](HANDOVER.md) §4. Each item says where it is and what would close it. Source rows are in `decisions.md` and `progress.md`.

## Production configuration gaps (check first)

| Gap | Effect | Close by |
| --- | --- | --- |
| Console engine writes (Listmonk campaign schedule, pause and test send; n8n flow pause and parameter edits; new segment in Twenty) need engine tokens, which only the worker holds since PR-26 | In production those Console controls show the engine as not connected | **In progress at handover:** branch `pr/fix-console-engine-writes` moves these writes to worker jobs, so tokens stay worker-only. Until a `progress.md` row shows it merged, treat this gap as open |
| Platform MCP servers: the managed runtime gives every bound MCP server the per-run bearer token (HMAC, one client, one hour). `GOOGLE_ADS_MCP_URL`, `META_ADS_MCP_URL`, `GA4_MCP_URL` and `CITELADDER_MCP_URL` are one URL per install | Official platform MCP servers cannot validate that token or tell which client's account to read. Unset URLs fall back to the mock address, which is not running in production, so those tools fail | Host a small MCP gateway at `mcp.<domain>` that checks the run token, maps the client to its account and credentials, and forwards to the platform API or MCP |
| Temporal and the Metabase warehouse connection still use the `postgres` role | Metabase can read every schema | Create a read-only warehouse role and point `METABASE_WAREHOUSE_USER` at it |
| `APP_ENCRYPTION_KEY` and `CONTACT_KEY_SECRET` cannot be rotated in place | — | Add a re-seal and re-key migration |
| `.env` is not in the nightly backup set | A lost host without a copy of `.env` loses every sealed token | Keep `.env` in the password manager (operator guide) |
| A client id with a `token`, `api_key`, `api_user` or `client_secret` segment (for example `token_store`) makes its per-client setting names look like token names | `upgrade.sh` also seals `META_AD_ACCOUNT_TOKEN_STORE` in `core.secrets`. The value in `.env` still wins (the worker logs a warning), but the sealed copy is used after the line is removed | Avoid such client ids, or make `isStoredSecretName` skip the per-client setting prefixes |
| Per-client Meta, n8n flow and Chatwoot settings reach the worker through `client-settings.env`, but no approved Action has run against a real ad account, n8n or Chatwoot yet | A wrong value shows up only on the first real Action | Approve one Action per channel on a test account after setting the values (operator guide, "Per-client settings") |

Fixed after handover (PR-fix-production-wiring): the worker now receives `META_GRAPH_BASE_URL` and the per-client settings through `client-settings.env`, `deploy/engines/bootstrap.sh` accepts the Console's client ids (underscores included), and `install.sh` and `upgrade.sh` seal `MEDIA_*` tokens from `.env`. A test in `scripts/compose-apps.test.ts` fails when an app reads a variable that production neither passes nor covers.

## AI layer

- **The live eval was never run.** The build had no `ANTHROPIC_API_KEY`, so instructions were not tuned against a model. `eval-report.md` shows FakeRuntime at 100 %. Run the live eval after handover (operator guide).
- Measurement queries use the client time zone. Checks run on their IST schedules. `as_of` is the day after the last fully loaded ad day.
- Ad copy is one Messages API call outside `AgentRuntime` (needs owner). A copy job that runs past the 120 s stale window may race a retry.
- The skill daily cap converts USD to INR at `INR_PER_USD` (default 90). Agent cost on Connections is shown in USD.
- A copy-overlap guard for competitor-inspired briefs is not enforced inside actions-mcp.

## Data and writers that do not exist yet

- **Per-flow orders and revenue:** `flow_steps_daily` orders and revenue stay 0, and Home shows Abandoned checkout from campaign data only.
- **Connection state:** nothing updates `connections.last_sync_at` or `state`, so wizard-added connections stay "Off".
- **Segment membership:** no rule-based writer fills `contacts.segments`. Segments come from engines and the demo.
- **Segment AI notes:** none. Contacts shows "not measured".
- **CiteLadder visibility in the warehouse:** the Console does not read it, so Home's AI answers row stays "not connected".
- **Price mismatches:** "not measured" until the `audit_feed` job writes `feed_issues` for a real feed.
- **Competitor ads:** no worker schedule pulls Meta Ad Library ads yet (the `pull_competitor_ads` job). Tagging re-runs on ads with empty tags. The screen's as-of date and the worker's as-of date are not aligned. `creatives.first_seen` is not filled.
- **Airbyte raw rows** are read in id order. With append-mode syncs, read them in `_airbyte_extracted_at` order once the first incremental connection lands.
- The Airbyte path (`INGEST_MODE=airbyte`) was tested against recorded API shapes only. Watch the first real sync of each client in the worker logs.

## Console features deferred

- Contact search by name, phone or email. The Console holds only hashed keys, so this needs a keyed server-side search for admins.
- Report export (Home "Share report" copies the link; Skills reports print to PDF in the browser).
- Generator settings screen and generator health on Connections (CLI `media-generator.ts` only).
- Token rotation badge on Connections (data and CLI exist).
- Bull Board (a job history page) was not built, and `docs/07` no longer names it. Use the worker logs (`deploy/apps.sh logs worker`). Adding it safely needs an admin-only route in the Console and Redis access from the Console process.
- Skills: a marketer on/off switch per skill; picker search for clients with more than 200 campaigns or products; landing page load time is not measured.
- Ad drafts: video ads and per-ad placement in launches; editing copy or dropping ads while a launch is in review; video byte-range responses; thumbnails; deleting stored files from capped generate runs.
- Competitor ads: "Use in a brief" from the ad drawer.
- Flows: editing the WhatsApp send window (10:00 to 20:00 IST is fixed); the step card lacks template and Meta approval.
- Campaigns: Postiz schedule and pause from the Campaigns screen; ads calendar items arrive only with Actions.
- Listmonk and Chatwoot send form for segment-campaign Actions.
- Amazon Seller connection kind (out of scope, designed for).

## Engines and consent

- n8n has no conditional update, so two concurrent saves of the same flow can overwrite each other. The last write wins.
- Flow parameter values are stored as received, not as n8n confirms them. The n8n flow list is fetched twice per sync.
- The Shopify webhook HMAC is not verified inside n8n (mitigated; needs owner).
- Consent checks: flows re-read consent from Shopify before each send; Listmonk scheduling needs an email consent check over the campaign's reachable subscribers; messaging Actions execute only within 90 minutes of `send_at`. Verify them on the first real campaign of each channel.
- Per-client n8n credentials are created by hand in n8n (operator guide).
- Real Postiz recordings for contract tests need a connected channel.
- Client offboarding (delete schemas, engine data and backups older than 30 days) is a manual procedure. Archive marks the client inactive and turns off its checks; it deletes nothing.

## Build and test notes

- `services/worker/src/jobs.test.ts` (BullMQ) timed out once under full-suite load and passed on rerun.
- A failure in the chromium Playwright project skips the `demo-writers` specs that depend on it.
- E2E seeding runs in Playwright `globalSetup` (`e2e/seed-demo.ts`). New specs must not reseed.
- Prettier flags `packages/agents/src/harness.ts` and `services/worker/src/skills/run.test.ts` on `main`.
- `pnpm db:seed --scale` (1M orders) was deferred.
- The install gate (T051) and the nightly workflow ran `install.sh` in a fresh Ubuntu container, not on a real VM. Run `install.sh` on the production host and keep its output.
