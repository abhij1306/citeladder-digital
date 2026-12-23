# Agent evaluation report

Latest results, 2026-12-05 on `main`. Harness: `packages/agents/src/bin/run-scenarios.ts` (`pnpm eval`). Quality bar (`docs/03-ai-layer.md`): at least 80 % of expected fingerprints found, 0 invalid Actions, every run within its token budget. CI runs the fake runtime and must stay at 100 %.

Live eval: skipped for the 10 checks and 6 skills (managed agents need public MCP URLs, which the build session could not expose); the 2 ad writer scenarios ran live and pass.

## Fake runtime (CI)

Runtime: fake
Scenarios passed: 34/34 (100 %)
Expected fingerprints found: 22/22 (100 %)
Contract rejections: 0; Actions in negative scenarios: 0
Runs failed: 0; stopped at budget: 0
Bar met: yes

One positive and one negative scenario per check and skill, plus three writer scenarios. All pass; fingerprints found / expected in the positive scenario, token use of the larger run against its budget:

| Check, skill or writer | Positive found | Tokens / budget |
| --- | --- | --- |
| revenue_truth | 1/1 | 1,448 / 150,000 |
| profit_by_product | 1/1 | 984 / 150,000 |
| feed_audit | 2/2 | 1,276 / 150,000 |
| paid_vs_ai_answers | 2/2 | 2,225 / 150,000 |
| creative_fatigue | 2/2 | 1,643 / 150,000 |
| customer_voice_copy | 1/1 | 1,148 / 150,000 |
| lifecycle_gaps | 3/3 | 1,920 / 150,000 |
| budget_anomalies | 3/3 | 3,981 / 30,000 |
| incrementality_plan | 1/1 | 1,136 / 150,000 |
| competitor_ads | 1/1 | 1,708 / 150,000 |
| skill:campaign_post_mortem | 1/1 | 1,440 / 120,000 |
| skill:client_month_report | 0/0 (raises none) | 549 / 120,000 |
| skill:keyword_audit | 1/1 | 1,404 / 120,000 |
| skill:landing_page_check | 1/1 | 811 / 120,000 |
| skill:product_deep_dive | 1/1 | 937 / 120,000 |
| skill:search_term_waste | 1/1 | 922 / 100,000 |
| writer:ad_copy | — | 340 / 20,000 |
| writer:ad_prompt | — | 142 / 20,000 |
| writer:creator_script | — | 578 / 20,000 |

## Managed runtime

- **Ad writers:** run live through `ManagedAgentsRuntime.runWriter`, three runs each after the prompt-length fix (the prompt rules now state the 1,000-character limit): 6/6 pass, no competitor named, every run under 11 % of its 20,000-token budget, about $0.02 per run. Writers raise no Actions, so the fingerprint parts of the bar do not apply.
- **Checks and skills:** not run. No live pass rate, fingerprint count or token use yet.

## Running the live eval

1. Set `ANTHROPIC_API_KEY` and `MCP_RUN_TOKEN_SECRET` (32+ characters).
2. Expose three ports of the machine running the harness on public HTTPS URLs (for example a Cloudflare tunnel): `ACTIONS_MCP_PORT`, `WAREHOUSE_MCP_PORT`, `MOCKS_PORT` with the matching `ACTIONS_MCP_URL`, `WAREHOUSE_MCP_URL`, `MOCKS_BASE_URL`.
3. Point `TEST_DATABASE_URL` (or `DATABASE_URL`) at a Postgres 16 where the harness may create throwaway databases.
4. Run `AGENT_RUNTIME=managed pnpm eval` (or `pnpm --filter @citeladder/agents run eval -- --live`) and replace the "Managed runtime" section with the report and date.
5. If a check finds under 80 % of its fingerprints or raises an invalid Action, tune `packages/agents/<check>/instructions.md` and rerun it with `--check <check_key>`. Keep the fake run at 100 %.
