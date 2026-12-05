# Agent evaluation report

Date: 2026-12-05 (final acceptance re-run on `main` at c01604d plus PR-final-acceptance-2; same results as the first run on 0a1ffce). Harness: `packages/agents/src/bin/run-scenarios.ts` (`pnpm eval`), quality bar from `docs/03-ai-layer.md`: at least 80 % of expected fingerprints found, 0 invalid Actions, every run within its check's token budget. CI runs the fake runtime and must stay at 100 %.

Live eval (2026-12-05, with the owner's key): partial. The two ad writer scenarios ran against real Claude and pass (see "Managed runtime"). The 10 checks and 6 skills did not run live: the managed agents call the MCP servers from Anthropic's network, and the build session could not expose public URLs for them. Check and skill instructions are still untuned against a model.

## Fake runtime (CI)

Covers the 10 checks (the 9 in `03` plus `competitor_ads`) and the 6 skills, one positive and one negative scenario each, plus two ad writer scenarios (`writer:ad_copy`, `writer:ad_prompt`, added by PR-security-hardening). Skill scenarios also fail when a report figure is missing from the evidence.

Runtime: fake
Scenarios passed: 34/34 (100 %)
Expected fingerprints found: 22/22 (100 %)
Contract rejections: 0; Actions in negative scenarios: 0
Runs failed: 0; stopped at budget: 0
Cost: $0.00
Bar met: yes

| Check | Scenario | Kind | Status | Found | Unexpected | Rejections | Tokens / budget | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| revenue_truth | negative | negative | ok | 0/0 | - | 0 | 613 / 150000 | pass |
| revenue_truth | positive | positive | ok | 1/1 | - | 0 | 1448 / 150000 | pass |
| profit_by_product | negative | negative | ok | 0/0 | - | 0 | 172 / 150000 | pass |
| profit_by_product | positive | positive | ok | 1/1 | - | 0 | 984 / 150000 | pass |
| feed_audit | negative | negative | ok | 0/0 | - | 0 | 260 / 150000 | pass |
| feed_audit | positive | positive | ok | 2/2 | - | 0 | 1276 / 150000 | pass |
| paid_vs_ai_answers | negative | negative | ok | 0/0 | - | 0 | 899 / 150000 | pass |
| paid_vs_ai_answers | positive | positive | ok | 2/2 | - | 0 | 2225 / 150000 | pass |
| creative_fatigue | negative | negative | ok | 0/0 | - | 0 | 520 / 150000 | pass |
| creative_fatigue | positive | positive | ok | 2/2 | - | 0 | 1643 / 150000 | pass |
| customer_voice_copy | negative | negative | ok | 0/0 | - | 0 | 168 / 150000 | pass |
| customer_voice_copy | positive | positive | ok | 1/1 | - | 0 | 1148 / 150000 | pass |
| lifecycle_gaps | negative | negative | ok | 0/0 | - | 0 | 599 / 150000 | pass |
| lifecycle_gaps | positive | positive | ok | 3/3 | - | 0 | 1920 / 150000 | pass |
| budget_anomalies | negative | negative | ok | 0/0 | - | 0 | 1045 / 30000 | pass |
| budget_anomalies | positive | positive | ok | 3/3 | - | 0 | 3981 / 30000 | pass |
| incrementality_plan | negative | negative | ok | 0/0 | - | 0 | 160 / 150000 | pass |
| incrementality_plan | positive | positive | ok | 1/1 | - | 0 | 1136 / 150000 | pass |
| competitor_ads | negative | negative | ok | 0/0 | - | 0 | 125 / 150000 | pass |
| competitor_ads | positive | positive | ok | 1/1 | - | 0 | 1708 / 150000 | pass |
| skill:campaign_post_mortem | negative | negative | ok | 0/0 | - | 0 | 507 / 120000 | pass |
| skill:campaign_post_mortem | positive | positive | ok | 1/1 | - | 0 | 1440 / 120000 | pass |
| skill:client_month_report | negative | negative | ok | 0/0 | - | 0 | 186 / 120000 | pass |
| skill:client_month_report | positive | positive | ok | 0/0 | - | 0 | 549 / 120000 | pass |
| skill:keyword_audit | negative | negative | ok | 0/0 | - | 0 | 481 / 120000 | pass |
| skill:keyword_audit | positive | positive | ok | 1/1 | - | 0 | 1404 / 120000 | pass |
| skill:landing_page_check | negative | negative | ok | 0/0 | - | 0 | 126 / 120000 | pass |
| skill:landing_page_check | positive | positive | ok | 1/1 | - | 0 | 811 / 120000 | pass |
| skill:product_deep_dive | negative | negative | ok | 0/0 | - | 0 | 208 / 120000 | pass |
| skill:product_deep_dive | positive | positive | ok | 1/1 | - | 0 | 937 / 120000 | pass |
| skill:search_term_waste | negative | negative | ok | 0/0 | - | 0 | 85 / 100000 | pass |
| skill:search_term_waste | positive | positive | ok | 1/1 | - | 0 | 922 / 100000 | pass |
| writer:ad_copy | cool_quilts | positive | ok | 0/0 | - | 0 | 340 / 20000 | pass |
| writer:ad_prompt | balcony_light | positive | ok | 0/0 | - | 0 | 142 / 20000 | pass |

## Managed runtime (2026-12-05)

Run from the build session on `main` at a7955cb, `ANTHROPIC_API_KEY` set from the owner's key for the eval commands only.

### Checks and skills: not run

`AGENT_RUNTIME=managed pnpm --filter @citeladder/agents run eval -- --live` printed:

```
Runtime: managed
Live eval skipped: the managed runtime reaches this machine's servers through public URLs; set ACTIONS_MCP_URL, WAREHOUSE_MCP_URL, MOCKS_BASE_URL, ACTIONS_MCP_PORT, WAREHOUSE_MCP_PORT, MOCKS_PORT (each URL forwarding to its port here).
```

The cloud build session has no inbound route, and opening a public tunnel from it was not allowed. The `@live` smoke test (`packages/agent-runtime/src/live.test.ts`) needs `LIVE_MOCKS_PUBLIC_URL` for the same reason and was skipped. So for the 10 checks and 6 skills there is no live pass rate, fingerprint count, invalid-Action count or token use yet. Run them on a machine with a tunnel (steps below).

### Ad writers: run live

The writer scenarios use no MCP tools, so they ran through `ManagedAgentsRuntime.runWriter` and `runWriterScenario` (the harness's writer path) directly, one scenario at a time. The API key was accepted (`GET /v1/models` 200).

First run found a real defect: `writer:ad_prompt` / `balcony_light` failed with "the prompt answer did not fit". Claude wrote a 1,150-character prompt; `promptSchema` refuses more than `LIMITS.adPromptChars` (1,000), and neither the rules nor the answer schema told the model the limit. Fixed in `packages/agent-runtime/src/ad-writer.ts`: the prompt rules ask for under 800 characters and say it is refused above 1,000, and the answer schema sets `maxLength` 1,000 (unit test added). Then three more runs:

| Run | Scenario | Status | Tokens / budget | Cost (list) | Seconds | Result |
| --- | --- | --- | --- | --- | --- | --- |
| before fix | writer:ad_copy / cool_quilts | ok | 4633 / 20000 | $0.02 | 11 | pass |
| before fix | writer:ad_prompt / balcony_light | ok | 1346 / 20000 | $0.01 | 6 | fail: prompt over 1,000 characters |
| 1 | writer:ad_copy / cool_quilts | ok | 1917 / 20000 | $0.02 | 11 | pass |
| 1 | writer:ad_prompt / balcony_light | ok | 1259 / 20000 | $0.01 | 5 | pass |
| 2 | writer:ad_copy / cool_quilts | ok | 2011 / 20000 | $0.02 | 12 | pass |
| 2 | writer:ad_prompt / balcony_light | ok | 570 / 20000 | under $0.01 | 4 | pass |
| 3 | writer:ad_copy / cool_quilts | ok | 1872 / 20000 | $0.02 | 11 | pass |
| 3 | writer:ad_prompt / balcony_light | ok | 598 / 20000 | under $0.01 | 5 | pass |

After the fix: 6/6 writer runs pass, no competitor named, every run under 11 % of its 20,000-token budget. Writers raise no Actions and have no fingerprints, so the quality bar's fingerprint and invalid-Action parts do not apply to them.

## Running the live eval after handover

1. Set `ANTHROPIC_API_KEY` and `MCP_RUN_TOKEN_SECRET` (32+ characters).
2. Expose three ports of the machine that runs the harness on public HTTPS URLs (for example a Cloudflare tunnel): set `ACTIONS_MCP_PORT`, `WAREHOUSE_MCP_PORT`, `MOCKS_PORT` and the matching `ACTIONS_MCP_URL`, `WAREHOUSE_MCP_URL`, `MOCKS_BASE_URL`. The managed agents call these from Anthropic's network.
3. Point `TEST_DATABASE_URL` (or `DATABASE_URL`) at a Postgres 16 the harness may create throwaway databases in.
4. Run `AGENT_RUNTIME=managed pnpm eval` (or `pnpm --filter @citeladder/agents run eval -- --live`). The report prints to stdout; paste it under a "Managed runtime" heading here with the date.
5. If a check finds under 80 % of its expected fingerprints or raises an invalid Action, tune `packages/agents/<check>/instructions.md` (method steps, thresholds wording, what never to propose) and rerun only that check with `--check <check_key>`. Keep the fake run at 100 % after any instruction change.
