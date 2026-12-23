# Known limits and deferred work

What is open as of 2026-12-05, with what would close it. Choices that need the owner are in [`HANDOVER.md`](HANDOVER.md) §4.

## Production configuration gaps (check first)

| Gap | Effect | Close by |
| --- | --- | --- |
| The platform MCP gateway has read only the mock Google Ads, Meta Graph, GA4 and CiteLadder APIs. CiteLadder has no public REST API; the gateway assumes the mock's `/v1/projects/<id>/{visibility,sources,objections}` shape | A field the real API names differently fails that tool with `upstream_error` (logged with the platform's answer) | Connect one test client per platform and call each tool once (operator guide) |
| `APP_ENCRYPTION_KEY` and `CONTACT_KEY_SECRET` cannot be rotated in place | — | Add a re-seal and re-key migration |
| `.env` is not in the nightly backup set | A lost host without a copy of `.env` loses every sealed token | Keep `.env` in the password manager (operator guide) |
| Per-client Meta, n8n flow and Chatwoot settings reach the worker through `client-settings.env`, but no approved Action has run against a real ad account, n8n or Chatwoot yet | A wrong value shows up only on the first real Action | Approve one Action per channel on a test account after setting the values (operator guide, "Per-client settings") |

## AI layer

- **Checks and skills have not run live.** Managed agents need public MCP URLs, which the build could not expose, so instructions are untuned against a model. Ad writers pass live. Steps in `eval-report.md`.
- Measurement queries use the client time zone. Checks run on their IST schedules. `as_of` is the day after the last fully loaded ad day.
- Ad copy and image prompts run through `AgentRuntime` (`runWriter`, no tools, 20,000-token budget, 100 s cap, below the 120 s stale window), and each run is written to `audit_log` as `agent.ad_copy` or `agent.ad_prompt`. Writer runs do not count toward the per-client daily skill cap. Competitor ad tagging (`ad-tagger.ts`) is still a direct Messages API call over public ad text.
- The skill daily cap converts USD to INR at `INR_PER_USD` (default 90). Agent cost on Connections is shown in USD.
- A copy-overlap guard for competitor-inspired briefs is not enforced inside actions-mcp.

## Data writers

`refresh` reads each raw stream again from the start once a day, and whenever a row lands behind the last one read. Google Ads history is also read again whenever its campaign or ad stream changes, because its creative totals are rebuilt from every ad row. During such a read, a record with several raw versions in different batches is written once per batch, so an older value can show for the few seconds before the newest one lands.

Flow attribution matches by offer code or UTM within 7 days of a send day, not per-recipient send logs (n8n reports step counts only); a changed `offer_code` credits older orders only through a UTM. Rules on CRM-only fields stay engine-owned. `pull_competitor_ads` reads at most 100 competitors per client (page ids first).

- **Segment AI notes:** none. Contacts shows "not measured".
- **Connection checks** for GA4 and WhatsApp use warehouse freshness. Nothing writes `ai_referrals_daily` yet. Shopify and Google Ads also use freshness, so a store with no orders for 3 days shows Needs attention.
- **Price mismatches:** "not measured" until the `audit_feed` job writes `feed_issues` for a real feed.
- **Conversion funnel:** `pull_ga4` has read only the mock GA4 API. Whether GA4 accepts sessions by landing page, device and event name in one report has to be confirmed on a real property. Steps count visits where the event happened at least once, in any order. GA4 misses visits with ad blockers or without consent, so the screen shows the counted Shopify orders next to the GA4 purchases. Days follow the GA4 property's time zone.
- **Page checks:** the rules look for words, tags and settings in the HTML, in English and with rupee prices. Content that an app adds later, text inside images and pages in other languages can cause a wrong "missing", so a person should look before acting. Speed is one request from the server, not a visitor's phone. Pages behind a login or a bot check cannot be read.
- **Landing page tests:** before and after, and two-page, comparisons do not split visitors at random, so other changes in the period can cause a difference; the screen says so. They count visits that started on the page. Looking at a running test shows no verdict until its last day is loaded.
- **Competitor ads:** the SearchApi source was built from its documented responses and has not run with a real key. It stores one image per ad (a preview frame for videos, when the answer has one) and reads at most 3 pages per competitor, so ads of a large advertiser beyond that are missed and not marked stopped. The Meta feed stores no images. A new competitor's ads arrive with the next daily pull. The screen's as-of date and the worker's as-of date are not aligned. `creatives.first_seen` is not filled.
- **Competitor ads:** API pulls store no asset files (the Ad Library returns snapshot links, not media). Tagging re-runs on ads with empty tags. The screen's as-of date and the worker's as-of date are not aligned. `creatives.first_seen` is not filled.
- **Direct pulls** (Shopify, Meta, Google Ads) were tested against the mock server only, built from the platforms' documentation. No real store or ad account has been read yet. Compare the first real load of each platform with the platform's own reports. Only INR accounts are accepted. Shopify test orders are skipped.
- The Airbyte path (`INGEST_MODE=airbyte`) was tested against recorded API shapes only. Watch the first real sync of each client in the worker logs.

## Console features deferred

- Contact search by name, phone or email. The Console holds only hashed keys, so this needs a keyed server-side search for admins.
- Client reports print English and Hindi. Other scripts and emoji are refused in the summary and the agency details, because the PDF has no font for them. An Action or plan title in another script prints without those letters.
- The demo data and its screen tests use fixed dates up to 30 November 2026, while the Console reads the real clock. Goals and reports offer the last six months, so their tests need newer demo dates by June 2027.
- Client reports are downloaded and sent by hand. The Console does not email them.
- AI videos: never run against a real Runway account, so quality and speed are unproven. A video that fails or times out is not counted in the monthly cap, though Runway may still charge for it; the draft says so when it knows. Videos are always vertical (720 × 1280).
- Generator health on Connections, and a settings screen for generators other than Runway (CLI `media-generator.ts` only).
- Token rotation badge on Connections (data and CLI exist).
- No job history page (Bull Board). Use the worker logs (`deploy/apps.sh logs worker`). Adding it safely needs an admin-only route in the Console and Redis access from the Console process.
- Skills: a marketer on/off switch per skill; picker search for clients with more than 200 campaigns or products; landing page load time is not measured.
- Ad drafts: new campaigns or ad sets from an ad sheet (it only adds ads to ad sets that exist, checked again at launch when Meta could not answer during the import); videos over 20 MB (Meta's chunked upload); per-ad placement in launches; editing copy or dropping ads while a launch is in review; video byte-range responses; deleting stored files from capped generate runs; an unused creative or video can stay in the Meta library when an answer is lost or a launch waits between the creative and its ad (it runs nothing and spends nothing).
- Competitor ads: "Use in a brief" from the ad drawer.
- Flows: editing the WhatsApp send window (10:00 to 20:00 IST is fixed); the step card lacks template and Meta approval.
- Campaigns: Postiz schedule and pause from the Campaigns screen; ads calendar items arrive only with Actions.
- Listmonk and Chatwoot send form for segment-campaign Actions.

## Engines and consent

- n8n has no conditional update, so two concurrent saves of the same flow can overwrite each other. The last write wins.
- Flow parameter values are stored as received, not as n8n confirms them. The n8n flow list is fetched twice per sync.
- Shopify webhooks are verified by the worker's gate (`X-Shopify-Hmac-Sha256` with `SHOPIFY_CLIENT_SECRET_<SLUG>`, or the secret of the app connected in the Console) before n8n sees them. A client without that secret gets every webhook refused (401) until it is sealed.
- Consent checks: flows re-read consent from Shopify before each send; Listmonk scheduling needs an email consent check over the campaign's reachable subscribers; messaging Actions execute only within 90 minutes of `send_at`. Verify them on the first real campaign of each channel.
- Per-client n8n credentials are created by hand in n8n (operator guide).
- Real Postiz recordings for contract tests need a connected channel.
- Lead forms: reading Meta and Google submissions has run only against test doubles; writing them was tried on a real Twenty 2.66. Only the name, email and phone are copied, other answers stay in the ad platform. Forms filled in from a Page without an ad are not read. Meta does not list deleted ads, so a lead that arrives within the hour before its ad is deleted is missed: pause or archive lead ads instead of deleting them. Google lead forms are read by the account's submission date.
- Twenty has no Lost step by default. Add one named Lost to the opportunity stages, or lost deals stay in their last stage and keep counting as open.
- Client offboarding (delete schemas, engine data and backups older than 30 days) is a manual procedure. Archive marks the client inactive and turns off its checks; it deletes nothing.
- Alert and summary sending has run only against test doubles. No email or WhatsApp message has reached a real inbox or phone yet. Send yourself a test after setup.
- Alerts read Meta, Google and Shopify days. Marketplace sales raise no alert yet. A lead generation client gets the spend, connection, goal and Action rules. Goals for qualified leads, customers won and cost per qualified lead raise no alert, because a recent month keeps filling up. A goal alert also waits while the orders, leads or spend behind it are more than a day behind.

## Build and test notes

- `services/worker/src/jobs.test.ts` (BullMQ) timed out once under full-suite load and passed on rerun.
- A failure in the chromium Playwright project skips the `demo-writers` specs that depend on it.
- E2E seeding runs in Playwright `globalSetup` (`e2e/seed-demo.ts`). New specs must not reseed.
- `pnpm db:seed --scale` (1M orders) was deferred.
- The install gate (T051) and the nightly workflow ran `install.sh` in a fresh Ubuntu container, not on a real VM. Run `install.sh` on the production host and keep its output.
- Creative scores: Meta ads only; results are the ones Meta reports, because orders matched in Shopify are known per campaign and not per ad; angles and offers are read from English ad text by fixed rules, so other languages and words inside images or videos are missed; ads that mix several texts (dynamic creative) take part only through their format; ads are compared as they ran, not in a controlled test, so a score shows what went together with results.
