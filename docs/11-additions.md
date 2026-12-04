# 11 — Additions: skills, competitor ads, ad creation

Owner spec, 2026-12-04. Built as milestone M5b (`docs/10-plan.md`, tasks T070–T075, PR-29 to PR-34).

## Summary

Three additions to the CiteLadder Digital build, about 6 PRs, built after the current plan (PR-28). They reuse the agent runtime, Actions, approval and measurement already in the plan.

| # | Addition | What a marketer gets | Build | PRs |
| --- | --- | --- | --- | --- |
| 1 | On-demand skills | Run an analysis now (keyword audit, search-term waste, landing page check) and get a report plus Actions | Full | 2 |
| 2 | Competitor ad tracking | Daily view of competitors' ads, long runners flagged, a weekly brief, briefs for our own creative | Full, with a pluggable data source | 2 |
| 3 | Ad creation | Ad drafts with Claude-written copy, uploaded visuals, pre-score, approval, launch on Meta | Manual visuals now; generator slot (Higgsfield MCP or an API key) built but off | 2 |

Two findings shape the specs:

- **Meta's Ad Library API does not return Indian commercial ads.** It returns commercial ads only if they reached the EU, and never their spend or impressions ([source](https://www.shortsintel.com/guides/meta-ad-library-api)). Spec 2 therefore treats the data source as a plug: manual capture first, a licensed provider later.
- **Higgsfield's MCP server signs in with a Higgsfield account, not an API key,** and every generation through it uses paid credits ([source](https://higgsfield.ai/mcp)). Spec 3 supports both an MCP connection and a plain API key, behind one interface, off by default.

## Spec 1: On-demand skills

A skill is a named analysis a marketer runs now, on one client, and gets back a report in minutes. It uses the same agent runtime, read-only tools and Action contract as the 9 scheduled checks; the difference is who starts it and that it always returns a report.

**Why:** the 9 checks only run on a schedule. Marketers also need answers on request (before a client call, after a launch, when a number looks wrong).

### User flow

1. On any client screen, the marketer opens **Skills** (sidebar, under Insights) or the "Run a skill" button on Home, Products, Creatives or Campaigns.
2. They pick a skill, set its inputs (period, campaign, product, URL), and click Run.
3. The run shows live status (queued, reading data, writing). One run per skill per client at a time.
4. The result is a report page: one-line answer, findings table, evidence (queries and platform reads), and any Actions it raised, which land in **To review** like every other Action.
5. Reports are kept per client, listed on the Skills screen with who ran it, when, cost and inputs. A report can be exported as PDF or copied as Markdown for a client email.

### First skill set (v1)

| Skill | Inputs | Reads | Returns | May raise |
| --- | --- | --- | --- | --- |
| Keyword audit | Google Ads account, period (default 30 days) | Google Ads keywords and search terms, matched orders | Keywords scored by matched return; wasted spend; missing negatives | bid\_change, add\_negative (manual\_google) |
| Search-term waste | Campaign or all, period | Google Ads search terms | Terms with spend and no matched orders; proposed negatives list | add\_negative (manual\_google) |
| Landing page check | Product URL or top 20 by spend | Page fetch, feed row, ads pointing to it, CiteLadder page data | Price and stock match with feed and ads, load and offer data, missing answers to known objections | fix\_listing, copy\_change (manual\_other) |
| Campaign post-mortem | Campaign, period | Spend, claims, matched orders, creative health | What worked, what did not, with numbers; next-test ideas | creative\_brief, budget\_shift |
| Product deep dive | Product | Orders, margin after ads, returns, stock, reviews, AI answers | One-page product view and the actions it supports | pause\_ads, fix\_price, copy\_change |
| Client month report | Month | Every view in the warehouse | Draft monthly report for the client: results, what changed, next month | none |

New skills are added as folders, not code: `packages/agents/skills/<skill_key>/` with `instructions.md`, `inputs.json` (zod-checked form), `tools.json`, `budget.json` (token cap, max run time) and `scenarios/` (at least one positive and one negative), the same shape as the checks.

### Data model (core schema)

| Table | Key columns |
| --- | --- |
| skills | skill\_key, title, description, inputs\_schema, enabled, token\_budget, version |
| skill\_runs | id, client\_id, skill\_key, inputs, started\_by, status (`queued`, `running`, `ok`, `failed`, `budget_stopped`), started\_at, finished\_at, tokens\_in, tokens\_out, cost\_usd\_micros, report (jsonb), report\_md, error |
| actions | adds nullable `skill_run_id` (composite FK with client\_id), so an Action shows whether a check or a skill raised it |

### Runtime

- Console POST queues a `skill_run` BullMQ job; the worker runs it through `AgentRuntime` with the skill's tools and budget. FakeRuntime in CI.
- Same tool set as checks: warehouse-mcp (read-only per-client role), platform read MCPs, CiteLadder, plus `actions.create`. Skills never write to a platform.
- Report output is a fixed JSON shape: `answer`, `findings[]` (each with numbers and evidence refs), `actions_raised[]`, `caveats[]`. The Console renders it; the model never writes HTML.
- Numbers in the report must come from tool results. The eval fails a scenario if a figure in `answer` or `findings` does not appear in the evidence.
- Budget: per-skill token cap and a 10-minute limit; per-client daily skill spend cap in client settings (default ₹1,500). Over the cap, Run is disabled with the reason.

### API

| Method and path | Does |
| --- | --- |
| GET `/api/c/:client/skills` | Skills with inputs schema, last run, cost today |
| POST `/api/c/:client/skills/:key/runs` | `{inputs}` → queued run id |
| GET `/api/c/:client/skill-runs?skill=&page=` | Run history |
| GET `/api/skill-runs/:id` | Status and report |

### UI

- **Skills** screen: skill cards in a grid (title, one-line description, last run, Run), run history table below.
- **Report** page: answer line, findings table, evidence list, raised Actions, cost and run time, Export.
- States: queued and running show a live step line; failed shows what failed and Retry; budget stop says so and keeps the partial findings marked partial.

### Acceptance

- `pnpm eval` covers every skill's scenarios; FakeRuntime 100 %.
- E2E on the demo client: run Keyword audit → report shows the demo's wasted terms → its Action appears in To review with the skill named.
- A skill run cannot read another client's schema (isolation test) and cannot call any platform write.
- Daily cap blocks a run and shows the reason.

## Spec 2: Competitor ad tracking

The tool keeps a per-client library of competitors' ads, tracks how long each runs, and a weekly check turns it into a brief and creative Actions. Ads that keep running for weeks are the useful signal: advertisers rarely keep paying for an ad that does not sell.

### Data sources and their limits

The source is a plug (`CompetitorAdSource`), because no single source covers Indian commercial ads.

| Source | Covers | Limits | v1 |
| --- | --- | --- | --- |
| Manual capture | Any ad a marketer sees: Meta Ad Library website, Google Ads Transparency Center, Instagram, YouTube | Coverage depends on the team; days running needs a re-check | On, default |
| Meta Ad Library API (`ads_archive`) | Commercial ads that reached the EU; political and issue ads anywhere | Indian-only commercial ads are not returned; no spend or impressions for commercial ads; needs identity verification and a Meta app ([source](https://www.shortsintel.com/guides/meta-ad-library-api)) | Built; useful for clients selling into the EU or UK |
| Licensed ad-intelligence provider | Depends on vendor | Paid; vendor must state lawful sourcing; chosen after a trial | Adapter interface and one stub; enabled after handover |
| Google Ads Transparency Center | Google and YouTube ads | No official API ([source](https://adlibrary.com/posts/eu-dsa-ad-repositories-developers)) | Manual capture only |

The tool does not scrape the Meta Ad Library website or other platforms' sites; Meta's terms bar automated collection without permission.

### Manual capture flow

1. Competitors per client come from CiteLadder's competitor list for that project, editable in the Console (name, Facebook page, Instagram handle, website).
2. On **Competitor ads**, the marketer clicks Add ad: paste the Ad Library or ad URL, upload the image or video (or a screenshot), and fill the start date shown in the library. Copy text is pasted or read from the upload.
3. Claude tags each ad: format, angle (price, quality, gifting, festival, social proof, problem-solution), offer, product category, hook in the first line or 3 seconds.
4. A weekly reminder lists ads not re-checked in 7 days; the marketer marks each still running or stopped (one click). Days running = last seen active minus start date.

### Data model (core schema, per client)

| Table | Key columns |
| --- | --- |
| competitors | id, client\_id, name, fb\_page\_id, ig\_handle, website, source (`citeladder`, `manual`) |
| competitor\_ads | id, client\_id, competitor\_id, source (`manual`, `meta_api`, `provider`), external\_ref, platform, format, first\_seen, start\_date, last\_seen\_active, status (`running`, `stopped`, `unknown`), copy\_text, asset\_ref, landing\_url, tags (jsonb), captured\_by |
| competitor\_ad\_checks | id, competitor\_ad\_id, checked\_at, status, checked\_by or source |

Assets are stored in the object store used by backups, private to Cube27. They are references for analysis, never reused in our ads.

### The check: `competitor_ads`

- Schedule: Monday 07:00 client time, after `revenue_truth`.
- Reads: competitor ads, our own creative health and matched results, customer voice objections.
- Flags:
  - Long runners: running 30 days or more (threshold per client).
  - New angle or offer: a tag combination this competitor had not used in 90 days.
  - Concept tested hard: 5 or more variants of the same concept started within 14 days.
  - Gap: an angle that several competitors run long that we have no live ad for.
- Output: a weekly brief on the Competitor ads screen (what changed, top long runners, gaps) and up to 2 `creative_brief` Actions. Each brief names the angle and the evidence, and writes our own concept from the client's products, offer and customer words. Never copy a competitor's text, visuals or layout.
- Unknown is not zero: if no ad was captured or re-checked this week, the brief says coverage is thin and raises nothing.

### UI

- **Competitor ads** screen under Insights: this week's brief at the top; filters by competitor, status, angle, format; a grid of ad cards (asset, competitor, days running, angle tags, status); Add ad; Re-check due (count).
- Ad detail drawer: asset, copy, dates, check history, tags, "Use in a brief".
- Creatives screen links to briefs raised from competitor gaps.

### Acceptance

- Demo data: 4 competitors, 40 captured ads with dates; the check flags the expected long runners and one gap; eval 100 % on FakeRuntime with one negative scenario (thin coverage raises nothing).
- Meta API adapter: contract test against the mock server's `ads_archive` with real field names; disabled when no token.
- A brief's concept text shares no sentence with any competitor ad copy (test with an overlap check).
- Assets are reachable only through the Console with an authenticated session.

## Spec 3: Ad creation

Marketers build ad drafts in the Console: Claude writes the copy, a person supplies the visuals, the tool pre-scores, a marketer approves, and the worker launches on Meta. Visuals are manual in v1. A generator slot is built behind one interface and stays off until Cube27 connects a provider such as Higgsfield.

### Flow

1. **Start.** From a `creative_brief` Action (creative fatigue, competitor gap, a skill) or New draft on the Creatives screen. The brief carries angle, audience, product and offer, objection to answer, and the ad set it is for.
2. **Copy.** Claude writes 3 to 5 variants each of primary text, headline and description, in the client's tone and using customer words from reviews. Rules: no claims the product page does not support, no competitor names, price and offer only from the feed.
3. **Visuals.** v1: the marketer uploads images or videos made by designers. Later: "Generate" calls the connected generator with a prompt Claude writes from the brief; results arrive as candidates the marketer accepts or discards.
4. **Assemble.** Each draft ad = visual + copy variant + destination URL + UTM tags (so revenue truth can match its orders) + target ad set + placement + status `paused`.
5. **Pre-score.** See below. Weak drafts are flagged, never blocked.
6. **Approve.** One `launch_ads` Action holds the batch (1 to 50 ads). The marketer can edit copy, drop ads, then approve or decline with a reason.
7. **Launch.** The worker uploads assets, creates the ad creatives and ads in the chosen ad sets as **paused**, re-reads them to confirm, then sets them active. Any failure stops the batch and reports which ads went live.
8. **Measure.** After 14 days (client setting), the measurement job compares the new ads with the ones they replaced on matched orders, not Meta's claims, and marks the Action verified or not.

### Generator slot (built now, off by default)

One interface, `MediaGenerator`, with three kinds set per Cube27 install, not per client:

| Kind | How it connects | Notes |
| --- | --- | --- |
| `none` (default) | Upload only | v1 behaviour |
| `mcp` | MCP server URL plus a sign-in. Higgsfield: `https://mcp.higgsfield.ai/mcp`, signs in with a Higgsfield account, no API key ([source](https://higgsfield.ai/mcp)) | Every generation through Higgsfield's MCP deducts paid credits ([source](https://app.notion.com/p/32d76ac1f70182b583c60126255e1cbb?pvs=25)) |
| `api` | Provider base URL plus API key, stored encrypted like platform tokens | For providers with a plain image or video API |

Rules for the slot:

- Generation is started only by a person in the Console, never by a scheduled check or skill.
- Claude writes the prompt from the brief; the generator tool call is made by the worker with the stored credential, so tokens never reach the model.
- Per-client monthly generation cap (count and ₹), shown on the draft; over the cap, Generate is disabled with the reason.
- Every generated asset is marked AI-generated in `ad_assets`, keeps its prompt and model, and must be accepted by a person before it can join a draft. Launch follows each platform's AI-disclosure rules.
- No real people's faces or likeness, no competitor brands or logos, no copyrighted characters in prompts; prompts are checked before sending.
- Health shows on Connections like any other connection (healthy, needs attention, off).

### Pre-score

- A score from 0 to 100 per draft ad, from the client's own past ads: format, angle tags, hook, offer, product margin and creative age, against matched return per ad.
- The basis is shown: "based on 46 past ads, last 12 months". With fewer than 20 past ads with matched orders, the score shows "not enough history" instead of a number.
- Claude adds a short critique against brand rules and the brief (first line too long, offer missing, objection not answered). The critique never changes the number.

### Data model (core schema)

| Table | Key columns |
| --- | --- |
| ad\_drafts | id, client\_id, brief\_action\_id, ad\_set\_ref, status (`draft`, `in_review`, `launched`, `declined`), created\_by |
| ad\_draft\_items | id, draft\_id, client\_id, asset\_id, primary\_text, headline, description, url, utm, score, score\_basis, critique, platform\_ad\_id |
| ad\_assets | id, client\_id, kind (`image`, `video`), storage\_ref, origin (`upload`, `generated`), generator\_kind, model, prompt, accepted\_by, accepted\_at |
| media\_generator | install-level: kind, endpoint, secret\_ref, monthly caps, enabled |

`launch_ads` joins the Action proposal union with executor `meta_mcp`; the Meta adapter adds `createAds` (asset upload, creative, ad, activate) with idempotency keys per draft item.

### Google Ads

Out of scope for v1 launch: Google writes stay manual until Cube27's developer token has the access level for writes. The same drafts can export responsive search ad headlines and descriptions as CSV for manual upload.

### Acceptance

- E2E on mocks: brief → draft with uploaded image and 3 copy variants → approve → the mock Meta log shows creatives and ads created paused, then activated → measurement completes with the time-travel clock.
- A batch with one failing ad stops and reports the exact ads that went live.
- With `media_generator.kind = none`, no Generate control appears; with a mock `mcp` and a mock `api` generator, Generate returns candidates, counts against the cap, and marks assets AI-generated.
- Pre-score shows "not enough history" on a client with under 20 matched past ads.

## Build plan changes

Add a milestone **M5b** with 6 PRs, run after PR-26 and before PR-27, so the final regression and the handover docs cover these features. PR-27 and PR-28 then depend on PR-34.

| PR | Tasks | Builder | Depends | Delivers |
| --- | --- | --- | --- | --- |
| PR-29 | T070 | ai (+ backend) | PR-12 | Skills runtime: `skills`, `skill_runs`, `skill_run_id` on actions, worker job, report JSON shape, budgets and daily cap, API, eval harness for skills, first 2 skills (Keyword audit, Search-term waste) |
| PR-30 | T071 | frontend (+ ai) | PR-29, PR-13 | Skills screen and report page; remaining 4 skills; export; e2e |
| PR-31 | T072 | data (+ backend) | PR-05, PR-04 | `competitors`, `competitor_ads`, `competitor_ad_checks`; `CompetitorAdSource` with manual, Meta `ads_archive` (mock route added) and provider stub; asset storage; demo competitors and 40 ads |
| PR-32 | T073 | ai + frontend | PR-31, PR-10, PR-13 | `competitor_ads` check with scenarios; weekly brief; Competitor ads screen, Add ad, re-check flow; e2e |
| PR-33 | T074 | frontend (+ ai) | PR-16, PR-12 | Ad drafts on Creatives: copy variants, upload, assemble, pre-score with basis, `MediaGenerator` (`none`, `mcp`, `api`) with mock generators, caps, AI-generated marking |
| PR-34 | T075 | backend | PR-33, PR-26 | `launch_ads` proposal type, Meta `createAds` (paused, verify, activate), batch failure handling, measurement, mock Meta writes, e2e |

### Decisions to record

| Decision | Why | Reverse by |
| --- | --- | --- |
| Competitor ad data comes from manual capture first; Meta `ads_archive` covers EU-reaching ads only; a licensed provider is a later plug | Meta's API skips non-EU commercial ads and their spend; no scraping of platform sites | Enable a provider adapter |
| Ad visuals are uploaded by people in v1; `MediaGenerator` ships with kind `none` | Owner ruling: creation manual for now, generator possible later | Set kind `mcp` (for example Higgsfield) or `api` and a cap |
| Generation is started only by a person, assets need acceptance, and credentials stay in the worker | Paid credits, brand and legal risk | — |
| New ads launch on Meta only; Google responsive search ads export as CSV until developer-token write access | Google write access needs approval | Add a Google `createAds` executor |
| Skills never write to platforms; they raise Actions like checks | Keeps one approval path | — |

### Open questions for the owner

- Which licensed competitor-ad provider to trial, if any, and its budget.
- Default monthly generation cap per client once a generator is connected.

## Sources

- [What the Meta Ad Library API returns, and what it leaves out](https://www.shortsintel.com/guides/meta-ad-library-api) (ShortsIntel, checked 1 Nov 2026)
- [EU DSA ad repositories: what developers can pull](https://adlibrary.com/posts/eu-dsa-ad-repositories-developers) (adlibrary.com)
- [Higgsfield MCP](https://higgsfield.ai/mcp)
- [What is Higgsfield MCP and how is it different from the web app](https://app.notion.com/p/32d76ac1f70182b583c60126255e1cbb?pvs=25) (Higgsfield help)
- [Argus by yes2growth](https://argus-ai.in) (comparison that prompted these additions)
