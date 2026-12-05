# Known limits and deferred work

This page lists what the build leaves open as of 2026-12-05. Choices that need the owner are in [`HANDOVER.md`](HANDOVER.md) §4. Each item says where it is and what would close it. Source rows are in `decisions.md` and `progress.md`.

## Production configuration gaps (check first)

| Gap | Effect | Close by |
| --- | --- | --- |
| The platform MCP gateway has read only the mock Google Ads, Meta Graph, GA4 and CiteLadder APIs. CiteLadder has no public REST API; the gateway assumes the mock's `/v1/projects/<id>/{visibility,sources,objections}` shape | A field the real API names differently fails that tool with `upstream_error` (logged with the platform's answer) | Connect one test client per platform and call each tool once (operator guide) |
| `APP_ENCRYPTION_KEY` and `CONTACT_KEY_SECRET` cannot be rotated in place | — | Add a re-seal and re-key migration |
| `.env` is not in the nightly backup set | A lost host without a copy of `.env` loses every sealed token | Keep `.env` in the password manager (operator guide) |
| Per-client Meta, n8n flow and Chatwoot settings reach the worker through `client-settings.env`, but no approved Action has run against a real ad account, n8n or Chatwoot yet | A wrong value shows up only on the first real Action | Approve one Action per channel on a test account after setting the values (operator guide, "Per-client settings") |

Fixed after handover: wizard-added connections are checked on save and hourly (`check_connections`), and `pull_citeladder` fills `visibility_weekly`, so Home's AI answers row shows the mention rate (PR-data-writers-a). Agents read Google Ads, Meta, GA4 and CiteLadder through `services/platform-mcp`, which verifies the run token, maps the run to its client's accounts and answers "not connected" instead of falling back to mocks (PR-mcp-gateway). Console engine writes run as worker jobs, so engine tokens stay worker-only (PR-27a). In PR-fix-production-wiring, the worker now receives `META_GRAPH_BASE_URL` and the per-client settings through `client-settings.env`, `deploy/engines/bootstrap.sh` accepts the Console's client ids (underscores included), and `install.sh` and `upgrade.sh` seal `MEDIA_*` tokens from `.env`. A test in `scripts/compose-apps.test.ts` fails when an app reads a variable that production neither passes nor covers. PR-security-hardening: Metabase reads the warehouse as the read-only `warehouse_reader` role and Temporal uses its own `temporal` login; ad copy runs through `AgentRuntime`; the media generator token is sealed only by its CLI; Shopify webhooks pass an HMAC gate before n8n.

## AI layer

- **The live eval was never run.** The build had no `ANTHROPIC_API_KEY`, so instructions were not tuned against a model. `eval-report.md` shows FakeRuntime at 100 %. Run the live eval after handover (operator guide).
- Measurement queries use the client time zone. Checks run on their IST schedules. `as_of` is the day after the last fully loaded ad day.
- Ad copy and image prompts run through `AgentRuntime` (`runWriter`, no tools, 20,000-token budget, 100 s cap, below the 120 s stale window), and each run is written to `audit_log` as `agent.ad_copy` or `agent.ad_prompt`. Writer runs do not count toward the per-client daily skill cap. Competitor ad tagging (`ad-tagger.ts`) is still a direct Messages API call over public ad text.
- The skill daily cap converts USD to INR at `INR_PER_USD` (default 90). Agent cost on Connections is shown in USD.
- A copy-overlap guard for competitor-inspired briefs is not enforced inside actions-mcp.

## Data and writers that do not exist yet

Fixed in PR-data-writers-b: `attribute_flows` writes per-flow orders and revenue, and `update_segments` writes segment membership for rules on warehouse fields (opt-ins, city, order count, spend, last order, consent). Limits that remain: flow matching is by offer code or UTM within 7 days of a send day, not by per-recipient send logs (n8n reports step counts, not who received a send); a changed `offer_code` matches only orders with the new code, so older orders with the old code keep credit only through a UTM; the demo's orders carry no `CART5` code or abandoned-checkout UTM, so Abandoned checkout shows 0 orders; Home's "Running now" still shows Abandoned checkout from campaign data; rules on CRM-only fields (job title and the like) stay engine-owned; `pull_competitor_ads` reads at most 100 competitors per client (those with a page id first).

- **Segment AI notes:** none. Contacts shows "not measured".
- **Connection checks** for GA4 and WhatsApp use warehouse freshness; nothing writes `ai_referrals_daily` yet, so a GA4 connection shows Needs attention until a GA4 reader exists. Shopify and Google Ads also use freshness, so a store with no orders for 3 days shows Needs attention.
- **Price mismatches:** "not measured" until the `audit_feed` job writes `feed_issues` for a real feed.
- **Competitor ads:** `pull_competitor_ads` runs daily since PR-data-writers-b; API pulls store no asset files (the Ad Library returns snapshot links, not media). Tagging re-runs on ads with empty tags. The screen's as-of date and the worker's as-of date are not aligned. `creatives.first_seen` is not filled.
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
- Shopify webhooks are verified by the worker's gate (`X-Shopify-Hmac-Sha256` with `SHOPIFY_CLIENT_SECRET_<SLUG>`) before n8n sees them. A client without that secret gets every webhook refused (401) until it is sealed.
- Consent checks: flows re-read consent from Shopify before each send; Listmonk scheduling needs an email consent check over the campaign's reachable subscribers; messaging Actions execute only within 90 minutes of `send_at`. Verify them on the first real campaign of each channel.
- Per-client n8n credentials are created by hand in n8n (operator guide).
- Real Postiz recordings for contract tests need a connected channel.
- Postiz downloads Prisma from the npm registry each time its container starts (`pnpm dlx prisma db push` in the image). The apps host needs outbound access to `registry.npmjs.org`; behind a TLS-intercepting proxy the container restarts until it is unhealthy.
- Client offboarding (delete schemas, engine data and backups older than 30 days) is a manual procedure. Archive marks the client inactive and turns off its checks; it deletes nothing.

## Build and test notes

- `services/worker/src/jobs.test.ts` (BullMQ) timed out once under full-suite load and passed on rerun.
- A failure in the chromium Playwright project skips the `demo-writers` specs that depend on it.
- E2E seeding runs in Playwright `globalSetup` (`e2e/seed-demo.ts`). New specs must not reseed.
- `pnpm db:seed --scale` (1M orders) was deferred.
- The install gate (T051) and the nightly workflow ran `install.sh` in a fresh Ubuntu container, not on a real VM. Run `install.sh` on the production host and keep its output.
