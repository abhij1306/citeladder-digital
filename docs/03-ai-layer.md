# 03 — AI layer

Each **check** is one AI agent with read-only tools and one write path: creating Actions through `actions-mcp`. Nothing touches a client's ad account or customers until a marketer approves.

## AgentRuntime

`packages/agent-runtime` exposes:

```ts
interface AgentRuntime {
  runCheck(input: {
    clientId: string;
    runId: string;               // agent_runs row; signed into the per-run MCP bearer token
    checkKey: CheckKey;
    instructions: string;        // packages/agents/<check>/instructions.md rendered with thresholds
    tools: ToolBinding[];        // { server: 'warehouse'|'actions'|'google_ads'|'meta_ads'|'ga4'|'citeladder', url }
    tokenBudget: number;
    context: Record<string, unknown>; // period, client timezone, last decline reasons
  }): Promise<{ status: 'ok' | 'failed' | 'budget_stopped'; tokensIn: number; tokensOut: number; costUsdMicros: number; transcriptRef: string; error?: string }>;
}
```

Implementations:

| Impl | Used in | Notes |
| --- | --- | --- |
| `ManagedAgentsRuntime` | production, `@live` tests | The model provider's hosted agents API. One agent definition per check (instructions + MCP tools), started per run with `clientId` and context. Model: `AGENT_MODEL`. If the Managed Agents API cannot do something this spec needs, implement `AgentSdkRuntime` behind the same interface, record the decision, and use it. |
| `FakeRuntime` | CI and default tests | Deterministic: for a check and a fixture scenario, calls the same MCP tools with scripted queries and emits the scripted Actions. Lets every downstream path be tested without a model. |

The worker picks the runtime from `AGENT_RUNTIME=managed|fake` (default `fake` when `ANTHROPIC_API_KEY` is unset; `sdk` is refused because Managed Agents covers the contract, see `docs/decisions.md`). `createRuntime` in `packages/agent-runtime` reads the env; `mcpServerUrls` resolves each server's URL.

## Tools exposed to agents

| Tool (MCP) | Server | Scope |
| --- | --- | --- |
| `sql.query` | warehouse-mcp | Read-only on `c_<client>`; 30 s timeout; 5,000-row cap and a `LIMITS.sqlResultChars` (100,000 characters) cap on the rows, whichever comes first (`truncated: true`; a first row over the size cap is an error); every query logged with row count |
| `sql.schema` | warehouse-mcp | Table/column list with descriptions for `c_<client>` |
| `google_ads.*` | platform-mcp gateway (Google Ads API) or mock | Read only; the run's customer id only |
| `meta_ads.*` | platform-mcp gateway (Meta Graph API) or mock | Read only; the run's ad account only |
| `ga4.*` | platform-mcp gateway (GA4 Data API) or mock | Read only; the run's property only |
| `citeladder.*` | platform-mcp gateway (CiteLadder API) or mock | Read only; the run's project only |
| `actions.create`, `actions.list_open` | actions-mcp | Create; list open Actions for dedupe |

Platform gateway: `services/platform-mcp` serves the four platform servers at `/<google-ads|meta-ads|ga4|citeladder>/mcp` with the tool names, inputs and result shapes of the mock MCP servers (one contract, `PLATFORM_TOOLS` in `packages/core/platform-tools.ts`). It verifies the per-run token with `MCP_RUN_TOKEN_SECRET` and takes the client only from it; no tool has a client, account or property input. Per client it reads `GOOGLE_ADS_CUSTOMER_ID_<SLUG>` + `GOOGLE_ADS_REFRESH_TOKEN_<SLUG>`, `META_AD_ACCOUNT_<SLUG>` + `META_ACCESS_TOKEN_<SLUG>`, `GA4_PROPERTY_ID_<SLUG>` + `GA4_REFRESH_TOKEN_<SLUG>`, `CITELADDER_PROJECT_ID_<SLUG>` (ids from `client-settings.env`, tokens from `core.secrets`, re-read every `LIMITS.platformSettingsTtlSeconds`); a platform without them answers `not_connected` and is never replaced by mock data. Calls are limited per client and platform (`LIMITS.platformToolCallsPerMinute`), time out after `LIMITS.platformRequestTimeoutMs`, read at most `LIMITS.platformReadRows` rows, redact emails and phone numbers from free text, and log client, run, tool, outcome and row count. The worker binds `PLATFORM_MCP_URL/<server>/mcp`; outside production an unset `PLATFORM_MCP_URL` still means the mock server, and in production it is refused.

## Action contract

Defined once as zod in `packages/core/action.ts`, exported as JSON Schema for actions-mcp.

```json
{
  "client_id": "demo_home_textiles",
  "check": "revenue_truth",
  "title": "Move ₹15,000 from Meta prospecting to Google Shopping",
  "priority": "high",
  "est_impact_paise_month": 3800000,
  "impact_kind": "revenue",
  "confidence": "medium",
  "finding": "Meta claims 58 orders; 41 match Shopify. Shopping loses 34% of impressions to budget.",
  "reasoning": ["17 claimed orders have no Shopify match in 7 days", "..."],
  "evidence": [
    {"source": "sql", "query": "select ...", "rows": 12, "snapshot": [{"campaign": "...", "matched_orders": 41}]},
    {"source": "google_ads", "call": "impression_share", "result": {"lost_budget": 0.34}}
  ],
  "proposal": {"type": "budget_shift", "executor": "manual_google", "from": "meta:123", "to": "google:456", "amount_paise_month": 1500000},
  "measurement": {"window_days": 14, "metric": "matched_revenue", "query_id": "matched_rev_by_campaign", "params": {"campaigns": ["meta:123","google:456"]}, "guardrail": {"metric": "cpa_paise", "campaign": "google:456", "op": ">", "value": 70000}},
  "fingerprint": "revenue_truth:budget_shift:meta:123>google:456"
}
```

`proposal.type` ∈ `budget_shift`, `pause_ads`, `resume_ads`, `fix_listing`, `fix_price`, `content_brief`, `bid_change`, `retire_creative`, `creative_brief`, `create_flow`, `segment_campaign`, `copy_change`, `investigate`, `test_plan`.
`proposal.executor` ∈ `meta_mcp`, `amazon_ads`, `manual_google`, `manual_other`, `n8n_flow`, `listmonk`, `chatwoot`, `none`.
`fix_price` and `fix_listing` take an optional `channel` (a sales channel from `SALES_CHANNELS`) when the change is on one marketplace's listing; the Action page shows it.

### Rules actions-mcp enforces (reject with a reason the agent can act on)

1. Schema valid; `client_id` equals the run's client.
2. Every number that appears in `title` and `finding` appears in `evidence` (normalize ₹, commas, %, L/K suffixes).
3. At most 5 Actions per run.
4. Dedupe: same `fingerprint` open → reject; recently declined (14 days) → reject unless any evidence number moved ≥ 20 %.
5. `measurement.query_id` exists in `packages/agents/measurement-queries/`.
6. Run budget: actions-mcp refuses writes after the run is marked `budget_stopped`.

## The checks

All live in `packages/agents/<check_key>/` with `instructions.md`, `tools.json`, `defaults.json` (schedule, thresholds, token budget), `scenarios/` (fixture scenarios with expected fingerprints for the eval harness).

| check_key | Schedule (IST) | Tools | Raises an Action when (default thresholds) | Typical proposal → executor |
| --- | --- | --- | --- | --- |
| `revenue_truth` | Mon 06:00 | sql, google_ads, meta_ads | A campaign's claims exceed matched orders by ≥ 25 % for 14 days; or matched return differs by ≥ 1.0× between campaigns while the better one loses ≥ 20 % impression share to budget | budget_shift → meta_mcp / manual_google |
| `profit_by_product` | daily 06:00 | sql | Margin after ads < 0 for 14 days; stock < 10 with ads running; return rate ≥ 15 % with ads running; per marketplace channel, margin after fees and the channel's ads < 0 for 14 days (pause the channel's single-product campaigns when ads cause the loss, skipping campaigns an open `marketplace_ads` Action names; reprice on that channel when fees and cost exceed the price) | pause_ads → meta_mcp / amazon_ads; fix_price (with `channel`) → manual_other |
| `feed_audit` | Wed 06:00 | sql, google_ads, meta_ads, citeladder | Site vs catalog price differs; required fields missing; product page lacks dated Offer data; ads without UTM; marketplace listing ≥ 10 % from the site price; confirmed product missing, inactive or out of stock on a channel that reports listings while the client holds stock; Amazon or Flipkart listing with < 3 bullet points, < 4 images or no title | fix_price / fix_listing (with `channel` for listings) → manual_other |
| `paid_vs_ai_answers` | Thu 06:00 | sql, google_ads, citeladder | Paid term where brand ranks #1 organically and is named in AI answers (cut bids); topic weak in both paid and AI answers (content brief) | bid_change → manual_google; content_brief → none |
| `creative_fatigue` | daily 06:00 | sql, meta_ads | CTR down ≥ 30 % over 14 days on a creative with ≥ 20 % of channel spend; one creative ≥ 50 % of spend | retire_creative → meta_mcp; creative_brief → none |
| `customer_voice_copy` | 1st of month 06:00 | sql, citeladder | Objection raised on ≥ 5 pages not answered on product pages / ad copy | copy_change → manual_other |
| `lifecycle_gaps` | Fri 06:00 | sql | Segment ≥ 500 reachable contacts with no flow; flow conversion < half of 30-day median | create_flow → n8n_flow; segment_campaign → listmonk / chatwoot |
| `budget_anomalies` | hourly | sql | Daily spend or CPA moves ≥ 50 % from its 14-day median; on Amazon, daily spend or ACoS (sales attributed by the marketplace) moves ≥ 50 % from its 14-day median | investigate → none |
| `incrementality_plan` | quarterly (1 Jan/Apr/Jul/Oct) | sql | ≥ 104 weeks of spend history and a channel ≥ 20 % of spend | test_plan → none |
| `marketplace_ads` | daily 06:30 | sql | Amazon search term with spend ≥ ₹300 and no orders in 14 days; ACoS above break-even ACoS after fees; ads spending on a product under 7 days of Amazon stock cover; campaign budget-capped every day at ≤ 50 % of break-even ACoS (shift from the worst campaign above break-even). Sales attributed by the marketplace are never mixed with matched Shopify orders; campaigns an open `profit_by_product` pause names are skipped | add_negative / bid_change / pause_ads / budget_shift → amazon_ads |
| `competitor_ads` | Mon 07:00 | sql (view `competitor_ads`), citeladder | An angle ≥ 3 competitors run for ≥ 30 days with no live creative of ours leading with it; nothing when no ad was captured or re-checked in the 7 days before `as_of` (thin coverage); at most 2 per run | creative_brief → none |
| `stock_cover` | daily 07:00 | sql | A channel (Shopify's own stock or a marketplace's) has < 10 days of cover at the 14-day sales rate and sold ≥ 5 units; never pauses ads (low-cover Amazon ads stay with `marketplace_ads`, low Shopify stock with ads with `profit_by_product`) | investigate → none |
| `lead_truth` | Mon 06:00, lead generation clients only | sql, google_ads, meta_ads | Over 28 days ending 14 days ago: a platform claims ≥ 20 leads and ≥ 25 % more than the client's own records hold; or cost per qualified lead differs ≥ 2.0× between campaigns with ≥ 5 qualified leads each while the better one is on Google and loses ≥ 20 % impression share to budget | investigate → none; budget_shift → manual_google |

`instructions.md` structure for every check: role (one paragraph), the data to look at (tables and columns), the method as numbered steps with the SQL patterns to use, the thresholds (templated), what makes a good Action, what never to propose, output = `actions.create` calls only. Include the client's last 10 decline reasons for this check from context.

## Lifecycle

1. Worker enqueues `agent_run` after `refresh` (or on schedule / Console "Run checks now").
2. Runtime runs; actions-mcp stores Actions as `to_review`; worker writes `agent_runs`.
3. Console: approve (optionally edit numeric proposal fields) / decline (reason required, chosen from a list + free text).
4. `execute_action`:
   - `meta_mcp`: one-shot execution with write scope for exactly the approved change (adapter `metaAds.applyBudget` / `pauseAd`), result into `action_events`.
   - `amazon_ads`: the same for Amazon campaigns (`amazon_ads:<campaign id>`): `addNegativeKeywords` (negative exact, only the missing terms), `planBids` + `applyBids` (enabled keyword and target bids of the campaign by `change_pct`, floor ₹1: the first attempt stores each current and new bid as a `bids_planned` note, every attempt writes those same amounts, and a bid that is neither value aborts `drifted`), `pauseCampaign`, `setCampaignBudget` (budget shift between two Amazon campaigns from the last sync's budgets). Each re-reads the campaign first and aborts `drifted` when it is gone, archived, paused (bids) or its budget moved.
   - `listmonk` / `chatwoot` / `n8n_flow`: adapter call (schedule campaign, enable flow template).
   - `manual_*`: Action shows a task card with steps; worker detects completion from the next sync (budget changed, price matches) and marks `executed`.
   - `none`: marked executed when the marketer clicks "Done".
5. `measure_action` at `executed_at + window_days`: run `query_id` before vs after windows, write the measured gain or "no effect"; guardrail breach during the window → alert + suggested revert Action.

**Runs.** `services/worker/src/agents/run.ts` runs one check per `agent_run` job (queue `agents`): scheduled per enabled check from `checks.schedule_cron` in `Asia/Kolkata` (`SCHEDULE_TIME_ZONE`), and started once for checks that never ran after the first refresh that has ad data. Each run renders the instructions with `thresholdsFor` and the last 10 decline reasons, binds the check's servers from `mcpServerUrls`, passes `{ client_id, as_of, timezone, decline_reasons }` (`as_of` = the day after the last complete ad day), and stores status, tokens, cost, `actions_raised` and `summary` (the top Action's finding). In production the agents reach the MCP servers at `https://mcp.<domain>/{actions,warehouse}/mcp`.

**Execution and measurement.** `services/worker/src/actions/`, queue `actions`. A per-client `actions_sweep` job every 5 minutes (client time zone) walks the client's `approved`, `executing` and `measuring` Actions in keyset batches of `LIMITS.actionSweepRows` (a failing Action is logged and skipped) and queues `execute_action` for `approved` Actions and for automatic executions with no note for an hour (job ids `<job>--<action id>--<UTC hour>`, so a failed job is queued again the next hour), detects completed manual Actions, watches guardrails and queues `measure_action` once a window has closed. `execute_action` moves `approved` → `executing` with a note `{kind: execution_started, baseline}` (campaign daily budgets from the last sync, reused on retry), then: `meta_mcp` budget shifts between two Meta campaigns move `amount_paise_month / 30` a day (lower the source first, each `applyBudget` expecting the synced budget, so a budget changed in Ads Manager since the last sync aborts as drifted); `pause_ads` → `pauseAd` per Meta target; `retire_creative` → `retireCreative`; `create_flow` → n8n `createFromTemplate` (template defaults, settings and credential ids from `N8N_FLOW_SETTINGS_<SLUG>` / `N8N_FLOW_CREDENTIALS_<SLUG>`) then `setActive`; `segment_campaign` → Listmonk `scheduleCampaign` or Chatwoot `scheduleWhatsappCampaign` (with the stored-consent `consentGate`) using the `approved` event's `payload.execution` (`executionInputSchema` in `packages/core/action.ts`; without it the Action waits for the marketer). Applied or unchanged writes give `executed` and status `measuring`; drifted or refused writes give `execution_failed` `{outcome, note, steps}` and status `failed` (the note starts `partly applied (...)` when earlier steps were applied; nothing is undone without a new approved Action). An exception (engine down after the adapter's own retries, bad engine settings) adds an `execution_error` note with the attempt's steps and is retried; the third one fails the Action (`LIMITS.executionAttempts`), naming any write an earlier attempt applied. Idempotency keys are `action:<id>:<step>`. Manual executors, `resume_ads` (no Meta resume write) and `none` stay `executing`: the sweep marks them `executed` (`by: detected`) when the next sync shows the change (budget moved from the baseline, campaign status paused/active, no open feed issue of the measured kind); briefs, bid and copy changes wait for the marketer's Done, which writes `executed` and sets `measuring` (Console). `measure_action` runs the query with `search_path` `c_<client>` and the client's `TimeZone` over `[d − window, d)` and `[d, d + window)`, `d` = client-local day of the `executed` event, due at local midnight of `d + window`; it writes `measured` `{outcome: improved | no_effect | not_measured, before, after, change, change_pct}` and status `verified` (moved the good way by ≥ `LIMITS.measureMinChangePct` %) or `no_effect` (also for `not_measured`, when either value is null). Lower is better for `campaign_cpa`, `campaign_spend`, `open_feed_issues`. Guardrails on `cpa_paise` / `spend_paise` with a campaign are checked from `d` to today while measuring; a breach writes a `guardrail_breach` note and one `to_review` revert Action (fingerprint `<check>:revert:<id>`; budget shift swapped, pause ↔ resume, otherwise `investigate`).

**Ad launches.** `launch_ads` (executor `meta_mcp`) is created only by a marketer from an ad draft; actions-mcp rejects it from runs (`person_only`). `execute_action` re-reads the draft (still `in_review` for this Action, every approved item present with an accepted visual), then calls `createAds`: (1) every ad set is checked before the first write (exists, in the expected campaign, active or paused, and within `LIMITS.metaAdsPerAdSet`, Meta's limit of 50 ads); (2) each video is uploaded once (`advideos`), its id stored on `ad_assets.platform_video_id`, and read until Meta reports `ready`; (3) per ad, in order: creative (`link_data`, or `video_data` with the cover's image hash), ad created `PAUSED`, read back; (4) each ad is set `ACTIVE`. The first ad Meta refuses (a 4xx, or a wrong read-back) stops the batch: the Action fails with a note naming the ads that went live and those left paused (nothing is undone). Meta ignores idempotency keys, so creative, ad and video creation is sent once and never repeated blindly: when an answer is lost, the next attempt looks for the ad (`cl-<item id>`) in the ad set first. A video still processing or a Meta rate limit (codes 4, 17, 32, 613, 80000, 80003, 80004, 80014) is not a failure: a `launch_waiting` note is added, the Action stays `executing` and a later sweep continues it, up to `LIMITS.adLaunchWaits` times. Measurement compares matched revenue of the draft's campaign 14 days before and after.

## Evaluation harness

`pnpm eval` runs every check's `scenarios/` through the chosen runtime against seeded fixtures and reports: Actions raised, fingerprint match vs expected, contract rejections, tokens, cost. CI runs it with `FakeRuntime` (must be 100 %). With `AGENT_RUNTIME=managed` it is the quality bar: ≥ 80 % expected fingerprints found, 0 invalid Actions, per-run cost under the check's budget. Write results to `docs/eval-report.md`.

### Check files and scenarios

- `tools.json`: `{ "servers": [...], "tools": [...] }`; `servers` are the MCP servers bound to the run (always `actions`), `tools` the tool names the instructions use.
- `defaults.json`: `schedule_cron`, `token_budget`, `thresholds`; a test keeps it equal to `CHECK_DEFAULTS` in `packages/core` (what new clients get). `instructions.md` uses every threshold as `{{name}}` and `{{decline_reasons}}`; `renderInstructions` refuses unknown placeholders, so callers render with `thresholdsFor(check, stored)` (defaults under the client's stored thresholds). The run context is `{ client_id, as_of, timezone, decline_reasons }`.
- `scenarios/<name>.json`: `kind` (`positive` | `negative`), `as_of`, `mocks` (mock-server scenario, default `demo`), `fixture` (SQL run in the client's `c_<client>` schema), `calls` (scripted MCP calls, each with an optional `expect` subset of its result), `actions` (scripted Actions without `client_id`/`check`, which the harness fills) and `expected_fingerprints`.
- The harness (`packages/agents/src/harness.ts`, CLI `src/bin/run-scenarios.ts`) creates a throwaway database, one client per scenario, and runs real actions-mcp, warehouse-mcp and the mock MCP servers. A fake scenario passes only when the run is `ok`, the accepted fingerprints equal the expected ones, no Action is rejected, every `expect` holds, every evidence item matches a tool result of the run (SQL: same query, same row count, snapshot rows found in the result; platform: same tool, result contains it), and each Action's measurement query runs. `--live` (or `AGENT_RUNTIME=managed`) uses the managed runtime; it needs `ANTHROPIC_API_KEY` (else it records "skipped: no key") and public `ACTIONS_MCP_URL`, `WAREHOUSE_MCP_URL`, `MOCKS_BASE_URL` forwarding to fixed `ACTIONS_MCP_PORT`, `WAREHOUSE_MCP_PORT`, `MOCKS_PORT` on the machine running it (else it records why it skipped). Rejections are counted by actions-mcp (`onCreate`) for both runtimes. The report goes to stdout only.

### Measurement queries

`packages/agents/measurement-queries/<query_id>.sql`: one statement run with `search_path` set to `c_<client>` and `TimeZone` to the client's time zone, parameters `$1` window start (date, inclusive), `$2` window end (date, exclusive), `$3` the Action's `measurement.params` (jsonb); it returns exactly one row with a `value` column (number, or null when not measured). Every parameter must be referenced. actions-mcp refuses to start without them; its image carries the folder (the image copies the repository).

## Cost control

Per-check `token_budget` (default 150k tokens; hourly `budget_anomalies` 30k). Runs stop at budget (`budget_stopped`). Daily cost per client shows on Connections and agents.

## Skills

A skill is a named analysis a marketer runs now on one client (before a client call, after a launch, when a number looks wrong). It uses the checks' runtime, read-only tools and Action contract, but a person starts it and it always returns a report. Skills never write to a platform; they raise Actions like checks.

| Skill | Inputs | Returns | May raise |
| --- | --- | --- | --- |
| `keyword_audit` | Google Ads account, period (30 days) | Google keywords scored by matched return, Amazon campaigns by ACoS (sales attributed by the marketplace), wasted spend, missing negatives | `bid_change`, `add_negative` (Amazon: executor `amazon_ads`) |
| `search_term_waste` | Campaign or all, period | Google terms with spend and no conversions and, for all campaigns, Amazon terms with spend and no attributed orders; proposed negatives | `add_negative` |
| `landing_page_check` | Product URL or top 20 by spend | Price and stock vs feed and ads, missing answers to known objections | `fix_listing`, `copy_change` |
| `campaign_post_mortem` | Campaign, period | What worked and what did not, with numbers; next tests | `creative_brief`, `budget_shift` |
| `product_deep_dive` | Product | Orders, margin after ads, returns, stock, reviews, AI answers | `pause_ads`, `fix_price`, `copy_change` |
| `client_month_report` | Month | Draft monthly client report | none |
| `channel_mix` | Period (30 days) | Revenue, share, fees, own ad spend and margin after fees and ads per sales channel; the channel to grow and the one to fix | none |

- Folders `packages/agents/skills/<skill_key>/`: `skill.json` (`title`, `description`, `check_key` used for the Actions it raises, `version`), `instructions.md`, `inputs.json` (`fields`: `period_days`, `campaign` with a platform, `account` with a platform), `tools.json` (read tools from the `SKILL_READ_TOOLS` allowlist plus `actions.create`; anything else fails to load), `budget.json` (`token_budget`, `max_run_seconds` ≤ 600) and `scenarios/` (positive and negative, with the scripted `report`). All seven above are installed. `skill.json` may set `raises_actions: false` (Client month report, Channel mix): its scenarios then raise no Action, while every other skill's positive scenario raises at least one; a skill without a positive and a negative scenario fails to load. Input kinds add `product` (required product id), `url` (page address or null for the top 20 by spend) and `month` (`YYYY-MM` or null for the last full month). The worker and `db:seed` sync them into `core.skills`.
- `AgentRuntime.runSkill(input)` takes `skillKey`, `allowedTools` and `maxRunSeconds`. The managed runtime creates agent `skill_<key>` whose MCP toolsets disable every tool except the listed ones (`default_config.enabled: false` plus `configs`), and returns the last `agent.message` text as `finalText`. FakeRuntime replays the skill scenario (the demo client gets the positive one) and records any call outside `allowedTools` as an error.
- `AgentRuntime.runWriter(input)` writes ad copy and image prompts (`task`: `ad_copy`, `ad_prompt`) and creator video scripts (`creator_script`) from the brief and product facts only; a script also gets the names, formats and click rates of up to three of the client's most clicked Meta ads from the last 90 days. No creator name, handle or contact detail is sent. The managed runtime runs agent `writer_<task>` with no MCP tools and no vault, the install model and the list-cost budget, and parses the last `agent.message` as JSON; FakeRuntime returns the writer script (`fakeAdWriterScript`). Budget 20,000 tokens and 100 s (`LIMITS.adWriter*`); every run is written to `audit_log`. `pnpm eval` runs the writer scenarios in `packages/agents/writers/`.
- Job `skill_run` (queue `agents`, job id `skill_run--<id>`): the run must be `queued`; the daily cap is checked again, then it moves to `running`, runs with context `{ client_id, as_of, timezone, inputs }`, parses the last message as `{ answer, findings[{title, detail, evidence[]}], caveats[] }`, adds `actions_raised` from `actions.skill_run_id` and `partial` (budget stop or failure), and stores `report` and `report_md`. A finished run whose report is missing, malformed or has a figure no evidence holds is stored as `failed` (with the report marked partial when it parsed); a budget-stopped or failed run keeps its report, marked partial, when it has one. A queued run that waited more than 30 minutes is failed instead of started. Actions from skills carry `skill_run_id` and no `run_id`.
- Spend: `cost_usd_micros` per run is turned into paise at `INR_PER_USD` (default 90, rounded up). A request is refused (`daily_cap`, with the reason) once today's skill spend, from the client's local midnight, plus a reserve for each queued or running run (its token budget at $10 per million tokens) reaches `clients.skill_daily_cap_paise` (default ₹1,500). One open run per skill per client; open runs older than 30 minutes (from queueing, then from the start) are failed. Skills share the fingerprints `skill:add_negative:google:<campaign_id>` and `skill:add_negative:amazon_ads:<campaign_id>` (an Amazon campaign with any open `…:add_negative:amazon_ads:<id>` Action is skipped).
- API: `GET /api/c/:client/skills` (skills, last run, cost today, cap), `POST /api/c/:client/skills/:key/runs` (202 `{run_id, status}` or 409 `{error, refused: {reason, message}}`), `GET /api/c/:client/skill-runs?skill=&page=`, `GET /api/skill-runs/:id` (report, `report_md`, raised Actions).
- Console: Skills screen under Insights and a report page per run; an Action a skill raised shows the skill's title ("Keyword audit skill") on the board, Home, the Action detail and its timeline, and is left out of the per-check counts on Connections and agents. `db:seed -- --skill-run <id>` runs one queued demo skill run with the FakeRuntime (used by the e2e).
- Eval: `run-scenarios` also runs skills (`--skill <key>`); a skill scenario fails when the report is missing or malformed, when a figure in the answer is in no evidence, or when a finding's figure is not in its own evidence.

## Competitor ads

The source is a plug (`CompetitorAdSource`, `@citeladder/adapters/competitor-ads`) because no single source covers Indian commercial ads. The tool never scrapes the Meta Ad Library website or other platforms' sites itself. SearchApi does collect from Meta's public site, and Meta's terms restrict automated collection without its permission, so turning it on is each install's own decision.

| Source | Covers | Status |
| --- | --- | --- |
| Manual capture (default) | Any ad a marketer sees (Ad Library site, Google Ads Transparency Center, Instagram, YouTube): URL, asset upload, start date, copy | On |
| Meta Ad Library API (`ads_archive`) | Commercial ads that reached the EU, the UK or Brazil, political ads anywhere; no spend or impressions; needs an identity-verified Meta app | On when `META_AD_LIBRARY_TOKEN` is set; pulled daily by `pull_competitor_ads` |
| SearchApi (`meta_ad_library`, paid) | Active commercial ads shown in one country (`SEARCHAPI_COUNTRY`, default `IN`), including ads that run only in India; copy, format, landing page, one image, start date; no spend | Off until `SEARCHAPI_API_KEY` is set; then pulled daily in place of the Meta feed. Up to `LIMITS.competitorProviderPages` (3) requests per competitor per day |

- Marketers add each client's competitors on the Competitor ads screen. A competitor with a Facebook page ID opens that page in the Ad Library and can be pulled by API; without one the link searches the brand name.
- When a pull lists every active ad of a page, the page's earlier pulled ads that are missing from it are marked stopped; a pull that hits the page limit stops nothing. An ad already added by hand is re-checked, not repeated. Each new ad's image is stored once, only from Meta's image host.
- The model tags each captured ad (format, angle, offer, product category, hook) in the `tag_competitor_ad` job. A weekly reminder lists ads not re-checked in 7 days; the marketer marks each running or stopped. Days running = last seen active minus start date.
- Assets are private objects in the backup bucket, reachable only through an authenticated Console route; they are references, never reused in our ads.
- The `competitor_ads` check (table above) writes a weekly brief and up to 2 `creative_brief` Actions. A brief names the angle and the evidence and writes our own concept from the client's products, offer and customer words; it never copies competitor text, visuals or layout. Thin coverage raises nothing.

## Ad creation

Marketers build ad drafts on Creatives (or from a `creative_brief` Action): the model writes the copy, a person supplies the visuals, the tool scores each ad, a marketer approves, and the worker launches on Meta.

1. **Copy.** `runWriter` (`ad_copy`) writes 3 to 5 variants each of primary text, headline and description in the client's tone; no claims the product page does not support, no competitor names, price and offer only from the feed.
2. **Visuals.** Uploaded by people. The `MediaGenerator` slot (install-level `none` (default), `mcp` such as Higgsfield, or `api`) can generate candidates when connected.
3. **Assemble.** Visual + copy variant + URL with UTM tags (so revenue truth can match its orders) + ad set + placement, status paused.
4. **Creative score** 0 to 100, where 50 is the client's usual (`packages/core/src/creative-scores.ts`). Every Meta ad of the last 12 months has a format (image, video, carousel), angles and an offer read from its own text by fixed rules, never by the model. For each value, ads that have it are compared with ads that do not, inside the same campaign only, on orders (leads for a lead generation client) for the money spent. The score is pulled towards 50 when little data backs it and always comes with a likely range, the number of ads and "early sign" until both sides have 5 ads and 50 expected results. Under 2 ads or 15 expected results on either side there is no score. A draft ad takes the middle of the scores of its own format, angles and offer. The model's critique never changes the number. Low scores never block an ad; the approval lists every ad's score.
5. **Approve.** "Send for approval" creates one `launch_ads` Action for the batch (1 to 100 ads, at most 50 in an ad set). Ads can also come from an ad sheet: every row is checked, and the worker job `ad_sets_check` asks Meta about each ad set (read only) before anything is added.
6. **Launch and measure.** As in "Ad launches" above; measured on matched orders after 14 days.

Generator rules: only a person starts a generation (never a check or skill); the model writes the prompt and the worker calls the generator with the sealed credential, so tokens never reach the model; prompts naming real people, competitor brands or copyrighted characters are refused; a per-client monthly cap (count and paise) disables Generate with the reason; generated assets are marked AI-generated, keep prompt and model, and need a person's acceptance before joining a draft. With Runway, one click makes one video, from words or from a picture the marketer uploaded (never a creator's content), on its own queue so slow videos do not hold up AI copy, and a draft makes one at a time. Google Ads launches stay manual: drafts export responsive search ad headlines and descriptions as CSV.
