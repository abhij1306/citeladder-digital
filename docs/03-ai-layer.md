# 03 — AI layer

Each **check** is one Claude agent with read-only tools and one write path: creating Actions through `actions-mcp`. Nothing touches a client's ad account or customers until a marketer approves.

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
| `ManagedAgentsRuntime` | production, `@live` tests | Claude Managed Agents. Read the current docs at docs.claude.com before writing it. One agent definition per check (instructions + MCP tools), started per run with `clientId` and context. Model: Claude Sonnet (latest); configurable per check. If the Managed Agents API cannot do something this spec needs, implement `AgentSdkRuntime` with the Claude Agent SDK (TypeScript) behind the same interface, record the decision, and use it. |
| `FakeRuntime` | CI and default tests | Deterministic: for a check and a fixture scenario, calls the same MCP tools with scripted queries and emits the scripted Actions. Lets every downstream path be tested without a model. |

The worker picks the runtime from `AGENT_RUNTIME=managed|fake` (default `fake` when `ANTHROPIC_API_KEY` is unset; `sdk` is refused because Managed Agents covers the contract, see `docs/decisions.md`). `createRuntime` in `packages/agent-runtime` reads the env; `mcpServerUrls` resolves each server's URL.

## Tools exposed to agents

| Tool (MCP) | Server | Scope |
| --- | --- | --- |
| `sql.query` | warehouse-mcp | Read-only on `c_<client>`; 30 s timeout; 5,000-row cap; every query logged with row count |
| `sql.schema` | warehouse-mcp | Table/column list with descriptions for `c_<client>` |
| `google_ads.*` | platform-mcp gateway (Google Ads API) or mock | Read only; the run's customer id only |
| `meta_ads.*` | platform-mcp gateway (Meta Graph API) or mock | Read only; the run's ad account only |
| `ga4.*` | platform-mcp gateway (GA4 Data API) or mock | Read only; the run's property only |
| `citeladder.*` | platform-mcp gateway (CiteLadder API) or mock | Read only; the run's project only |
| `actions.create`, `actions.list_open` | actions-mcp | Create; list open Actions for dedupe |

As built (PR-mcp-gateway): `services/platform-mcp` serves the four platform servers at `/<google-ads|meta-ads|ga4|citeladder>/mcp` with the tool names, inputs and result shapes of the mock MCP servers (one contract, `PLATFORM_TOOLS` in `packages/core/platform-tools.ts`). It verifies the per-run token with `MCP_RUN_TOKEN_SECRET` and takes the client only from it; no tool has a client, account or property input. Per client it reads `GOOGLE_ADS_CUSTOMER_ID_<SLUG>` + `GOOGLE_ADS_REFRESH_TOKEN_<SLUG>`, `META_AD_ACCOUNT_<SLUG>` + `META_ACCESS_TOKEN_<SLUG>`, `GA4_PROPERTY_ID_<SLUG>` + `GA4_REFRESH_TOKEN_<SLUG>`, `CITELADDER_PROJECT_ID_<SLUG>` (ids from `client-settings.env`, tokens from `core.secrets`, re-read every `LIMITS.platformSettingsTtlSeconds`); a platform without them answers `not_connected` and is never replaced by mock data. Calls are limited per client and platform (`LIMITS.platformToolCallsPerMinute`), time out after `LIMITS.platformRequestTimeoutMs`, read at most `LIMITS.platformReadRows` rows, redact emails and phone numbers from free text, and log client, run, tool, outcome and row count. The worker binds `PLATFORM_MCP_URL/<server>/mcp`; outside production an unset `PLATFORM_MCP_URL` still means the mock server, and in production it is refused.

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
`proposal.executor` ∈ `meta_mcp`, `manual_google`, `manual_other`, `n8n_flow`, `listmonk`, `chatwoot`, `none`.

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
| `profit_by_product` | daily 06:00 | sql | Margin after ads < 0 for 14 days; stock < 10 with ads running; return rate ≥ 15 % with ads running | pause_ads → meta_mcp; fix_price → manual_other |
| `feed_audit` | Wed 06:00 | sql, google_ads, meta_ads, citeladder | Site vs catalog price differs; required fields missing; product page lacks dated Offer data; ads without UTM | fix_price / fix_listing → manual_other |
| `paid_vs_ai_answers` | Thu 06:00 | sql, google_ads, citeladder | Paid term where brand ranks #1 organically and is named in AI answers (cut bids); topic weak in both paid and AI answers (content brief) | bid_change → manual_google; content_brief → none |
| `creative_fatigue` | daily 06:00 | sql, meta_ads | CTR down ≥ 30 % over 14 days on a creative with ≥ 20 % of channel spend; one creative ≥ 50 % of spend | retire_creative → meta_mcp; creative_brief → none |
| `customer_voice_copy` | 1st of month 06:00 | sql, citeladder | Objection raised on ≥ 5 pages not answered on product pages / ad copy | copy_change → manual_other |
| `lifecycle_gaps` | Fri 06:00 | sql | Segment ≥ 500 reachable contacts with no flow; flow conversion < half of 30-day median | create_flow → n8n_flow; segment_campaign → listmonk / chatwoot |
| `budget_anomalies` | hourly | sql | Daily spend or CPA moves ≥ 50 % from its 14-day median | investigate → none |
| `incrementality_plan` | quarterly (1 Jan/Apr/Jul/Oct) | sql | ≥ 104 weeks of spend history and a channel ≥ 20 % of spend | test_plan → none |
| `competitor_ads` | Mon 07:00 | sql (view `competitor_ads`), citeladder | An angle ≥ 3 competitors run for ≥ 30 days with no live creative of ours leading with it; nothing when no ad was captured or re-checked in the 7 days before `as_of` (thin coverage); at most 2 per run | creative_brief → none |

`instructions.md` structure for every check: role (one paragraph), the data to look at (tables and columns), the method as numbered steps with the SQL patterns to use, the thresholds (templated), what makes a good Action, what never to propose, output = `actions.create` calls only. Include the client's last 10 decline reasons for this check from context.

## Lifecycle

1. Worker enqueues `agent_run` after `refresh` (or on schedule / Console "Run checks now").
2. Runtime runs; actions-mcp stores Actions as `to_review`; worker writes `agent_runs`.
3. Console: approve (optionally edit numeric proposal fields) / decline (reason required, chosen from a list + free text).
4. `execute_action`:
   - `meta_mcp`: one-shot execution with write scope for exactly the approved change (adapter `metaAds.applyBudget` / `pauseAd`), result into `action_events`.
   - `listmonk` / `chatwoot` / `n8n_flow`: adapter call (schedule campaign, enable flow template).
   - `manual_*`: Action shows a task card with steps; worker detects completion from the next sync (budget changed, price matches) and marks `executed`.
   - `none`: marked executed when the marketer clicks "Done".
5. `measure_action` at `executed_at + window_days`: run `query_id` before vs after windows, write the measured gain or "no effect"; guardrail breach during the window → alert + suggested revert Action.

As built (PR-11): `services/worker/src/agents/run.ts` runs one check per `agent_run` job (queue `agents`): scheduled per enabled check from `checks.schedule_cron` in the client's time zone, and started once for checks that never ran after the first refresh that has ad data. Each run renders the instructions with `thresholdsFor` and the last 10 decline reasons, binds the check's servers from `mcpServerUrls`, passes `{ client_id, as_of, timezone, decline_reasons }` (`as_of` = the day after the last complete ad day), and stores status, tokens, cost, `actions_raised` and `summary` (the top Action's finding). In production the agents reach the MCP servers at `https://mcp.<domain>/{actions,warehouse}/mcp`. Details in `docs/decisions.md`.

As built (PR-12): `services/worker/src/actions/`, queue `actions`. A per-client `actions_sweep` job every 5 minutes (client time zone) walks the client's `approved`, `executing` and `measuring` Actions in keyset batches of `LIMITS.actionSweepRows` (a failing Action is logged and skipped) and queues `execute_action` for `approved` Actions and for automatic executions with no note for an hour (job ids `<job>--<action id>--<UTC hour>`, so a failed job is queued again the next hour), detects completed manual Actions, watches guardrails and queues `measure_action` once a window has closed. `execute_action` moves `approved` → `executing` with a note `{kind: execution_started, baseline}` (campaign daily budgets from the last sync, reused on retry), then: `meta_mcp` budget shifts between two Meta campaigns move `amount_paise_month / 30` a day (lower the source first, each `applyBudget` expecting the synced budget, so a budget changed in Ads Manager since the last sync aborts as drifted); `pause_ads` → `pauseAd` per Meta target; `retire_creative` → `retireCreative`; `create_flow` → n8n `createFromTemplate` (template defaults, settings and credential ids from `N8N_FLOW_SETTINGS_<SLUG>` / `N8N_FLOW_CREDENTIALS_<SLUG>`) then `setActive`; `segment_campaign` → Listmonk `scheduleCampaign` or Chatwoot `scheduleWhatsappCampaign` (with the stored-consent `consentGate`) using the `approved` event's `payload.execution` (`executionInputSchema` in `packages/core/action.ts`; without it the Action waits for the marketer). Applied or unchanged writes give `executed` and status `measuring`; drifted or refused writes give `execution_failed` `{outcome, note, steps}` and status `failed` (the note starts `partly applied (...)` when earlier steps were applied; nothing is undone without a new approved Action). An exception (engine down after the adapter's own retries, bad engine settings) adds an `execution_error` note with the attempt's steps and is retried; the third one fails the Action (`LIMITS.executionAttempts`), naming any write an earlier attempt applied. Idempotency keys are `action:<id>:<step>`. Manual executors, `resume_ads` (no Meta resume write) and `none` stay `executing`: the sweep marks them `executed` (`by: detected`) when the next sync shows the change (budget moved from the baseline, campaign status paused/active, no open feed issue of the measured kind); briefs, bid and copy changes wait for the marketer's Done, which writes `executed` and sets `measuring` (Console, PR-15). `measure_action` runs the query with `search_path` `c_<client>` and the client's `TimeZone` over `[d − window, d)` and `[d, d + window)`, `d` = client-local day of the `executed` event, due at local midnight of `d + window`; it writes `measured` `{outcome: improved | no_effect | not_measured, before, after, change, change_pct}` and status `verified` (moved the good way by ≥ `LIMITS.measureMinChangePct` %) or `no_effect` (also for `not_measured`, when either value is null). Lower is better for `campaign_cpa`, `campaign_spend`, `open_feed_issues`. Guardrails on `cpa_paise` / `spend_paise` with a campaign are checked from `d` to today while measuring; a breach writes a `guardrail_breach` note and one `to_review` revert Action (fingerprint `<check>:revert:<id>`; budget shift swapped, pause ↔ resume, otherwise `investigate`).

As built (PR-34): `launch_ads` (executor `meta_mcp`) is created only by a marketer from an ad draft; actions-mcp rejects it from runs (`person_only`). `execute_action` re-reads the draft (still `in_review` for this Action, every approved item present with an accepted image) and the ad set (exists, in the draft's campaign, active or paused), then calls `createAds`: per ad, in order, image upload, creative, ad created `PAUSED`, read back (same ad set and creative, paused); then each ad is set `ACTIVE`. The first ad Meta refuses (a 4xx, or a wrong read-back) stops the batch: the Action fails with a note naming the ads that went live and those left paused (nothing is undone). Idempotency: ads are named `cl-<item id>` and found again in the ad set on retry, write keys are `action:<id>:launch:<item id>:<step>`. Measurement compares matched revenue of the draft's campaign 14 days before and after.

## Evaluation harness

`pnpm eval` runs every check's `scenarios/` through the chosen runtime against seeded fixtures and reports: Actions raised, fingerprint match vs expected, contract rejections, tokens, cost. CI runs it with `FakeRuntime` (must be 100 %). With `AGENT_RUNTIME=managed` it is the quality bar: ≥ 80 % expected fingerprints found, 0 invalid Actions, per-run cost under the check's budget. Write results to `docs/eval-report.md`.

### Check files and scenarios (as built)

- `tools.json`: `{ "servers": [...], "tools": [...] }`; `servers` are the MCP servers bound to the run (always `actions`), `tools` the tool names the instructions use.
- `defaults.json`: `schedule_cron`, `token_budget`, `thresholds`; a test keeps it equal to `CHECK_DEFAULTS` in `packages/core` (what new clients get). `instructions.md` uses every threshold as `{{name}}` and `{{decline_reasons}}`; `renderInstructions` refuses unknown placeholders, so callers render with `thresholdsFor(check, stored)` (defaults under the client's stored thresholds). The run context is `{ client_id, as_of, timezone, decline_reasons }`.
- `scenarios/<name>.json`: `kind` (`positive` | `negative`), `as_of`, `mocks` (mock-server scenario, default `demo`), `fixture` (SQL run in the client's `c_<client>` schema), `calls` (scripted MCP calls, each with an optional `expect` subset of its result), `actions` (scripted Actions without `client_id`/`check`, which the harness fills) and `expected_fingerprints`.
- The harness (`packages/agents/src/harness.ts`, CLI `src/bin/run-scenarios.ts`) creates a throwaway database, one client per scenario, and runs real actions-mcp, warehouse-mcp and the mock MCP servers. A fake scenario passes only when the run is `ok`, the accepted fingerprints equal the expected ones, no Action is rejected, every `expect` holds, every evidence item matches a tool result of the run (SQL: same query, same row count, snapshot rows found in the result; platform: same tool, result contains it), and each Action's measurement query runs. `--live` (or `AGENT_RUNTIME=managed`) uses the managed runtime; it needs `ANTHROPIC_API_KEY` (else it records "skipped: no key") and public `ACTIONS_MCP_URL`, `WAREHOUSE_MCP_URL`, `MOCKS_BASE_URL` forwarding to fixed `ACTIONS_MCP_PORT`, `WAREHOUSE_MCP_PORT`, `MOCKS_PORT` on the machine running it (else it records why it skipped). Rejections are counted by actions-mcp (`onCreate`) for both runtimes. The report goes to stdout only.

### Measurement queries

`packages/agents/measurement-queries/<query_id>.sql`: one statement run with `search_path` set to `c_<client>` and `TimeZone` to the client's time zone, parameters `$1` window start (date, inclusive), `$2` window end (date, exclusive), `$3` the Action's `measurement.params` (jsonb); it returns exactly one row with a `value` column (number, or null when not measured). Every parameter must be referenced. actions-mcp refuses to start without them; its image carries the folder (the image copies the repository).

## Cost control

Per-check `token_budget` (default 150k tokens; hourly `budget_anomalies` 30k). Runs stop at budget (`budget_stopped`). Daily cost per client shows on Connections and agents.

## Skills (as built, PR-29)

- Folders `packages/agents/skills/<skill_key>/`: `skill.json` (`title`, `description`, `check_key` used for the Actions it raises, `version`), `instructions.md`, `inputs.json` (`fields`: `period_days`, `campaign` with a platform, `account` with a platform), `tools.json` (read tools from the `SKILL_READ_TOOLS` allowlist plus `actions.create`; anything else fails to load), `budget.json` (`token_budget`, `max_run_seconds` ≤ 600) and `scenarios/` (positive and negative, with the scripted `report`). Installed (PR-30): `keyword_audit`, `search_term_waste`, `landing_page_check`, `campaign_post_mortem`, `product_deep_dive`, `client_month_report`. `skill.json` may set `raises_actions: false` (Client month report): its scenarios then raise no Action, while every other skill's positive scenario raises at least one; a skill without a positive and a negative scenario fails to load. Input kinds add `product` (required product id), `url` (page address or null for the top 20 by spend) and `month` (`YYYY-MM` or null for the last full month). The worker and `db:seed` sync them into `core.skills`.
- `AgentRuntime.runSkill(input)` takes `skillKey`, `allowedTools` and `maxRunSeconds`. The managed runtime creates agent `skill_<key>` whose MCP toolsets disable every tool except the listed ones (`default_config.enabled: false` plus `configs`), and returns the last `agent.message` text as `finalText`. FakeRuntime replays the skill scenario (the demo client gets the positive one) and records any call outside `allowedTools` as an error.
- `AgentRuntime.runWriter(input)` writes ad copy and image prompts (`task`: `ad_copy`, `ad_prompt`) from the brief and product facts only. The managed runtime runs agent `writer_<task>` with no MCP tools and no vault, the install model and the list-cost budget, and parses the last `agent.message` as JSON; FakeRuntime returns the writer script (`fakeAdWriterScript`). Budget 20,000 tokens and 100 s (`LIMITS.adWriter*`); every run is written to `audit_log`. `pnpm eval` runs the writer scenarios in `packages/agents/writers/`.
- Job `skill_run` (queue `agents`, job id `skill_run--<id>`): the run must be `queued`; the daily cap is checked again, then it moves to `running`, runs with context `{ client_id, as_of, timezone, inputs }`, parses the last message as `{ answer, findings[{title, detail, evidence[]}], caveats[] }`, adds `actions_raised` from `actions.skill_run_id` and `partial` (budget stop or failure), and stores `report` and `report_md`. A finished run whose report is missing, malformed or has a figure no evidence holds is stored as `failed` (with the report marked partial when it parsed); a budget-stopped or failed run keeps its report, marked partial, when it has one. A queued run that waited more than 30 minutes is failed instead of started. Actions from skills carry `skill_run_id` and no `run_id`.
- Spend: `cost_usd_micros` per run is turned into paise at `INR_PER_USD` (default 90, rounded up). A request is refused (`daily_cap`, with the reason) once today's skill spend, from the client's local midnight, plus a reserve for each queued or running run (its token budget at $10 per million tokens) reaches `clients.skill_daily_cap_paise` (default ₹1,500). One open run per skill per client; open runs older than 30 minutes (from queueing, then from the start) are failed. Skills share the fingerprint `skill:add_negative:google:<campaign_id>`.
- API: `GET /api/c/:client/skills` (skills, last run, cost today, cap), `POST /api/c/:client/skills/:key/runs` (202 `{run_id, status}` or 409 `{error, refused: {reason, message}}`), `GET /api/c/:client/skill-runs?skill=&page=`, `GET /api/skill-runs/:id` (report, `report_md`, raised Actions).
- Console (PR-30): Skills screen under Insights and a report page per run; an Action a skill raised shows the skill's title ("Keyword audit skill") on the board, Home, the Action detail and its timeline, and is left out of the per-check counts on Connections and agents. `db:seed -- --skill-run <id>` runs one queued demo skill run with the FakeRuntime (used by the e2e).
- Eval: `run-scenarios` also runs skills (`--skill <key>`); a skill scenario fails when the report is missing or malformed, when a figure in the answer is in no evidence, or when a finding's figure is not in its own evidence.
