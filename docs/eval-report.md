# Agent evaluation report

Date: 2026-12-04. Harness: `packages/agents/src/bin/run-scenarios.ts` (`pnpm eval`), quality bar from `docs/03-ai-layer.md`: at least 80 % of expected fingerprints found, 0 invalid Actions, every run within its check's token budget. CI runs the fake runtime and must stay at 100 %.

Live eval: skipped: no key (ANTHROPIC_API_KEY is not set in the build session). Instructions were not tuned against a model; they stay as written in PR-09/PR-10.

## Fake runtime (CI)

Runtime: fake
Scenarios passed: 18/18 (100 %)
Expected fingerprints found: 16/16 (100 %)
Contract rejections: 0; Actions in negative scenarios: 0
Runs failed: 0; stopped at budget: 0
Cost: $0.00
Bar met: yes

| Check | Scenario | Kind | Status | Found | Rejections | Tokens / budget | Result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| revenue_truth | negative | negative | ok | 0/0 | 0 | 613 / 150000 | pass |
| revenue_truth | positive | positive | ok | 1/1 | 0 | 1448 / 150000 | pass |
| profit_by_product | negative | negative | ok | 0/0 | 0 | 172 / 150000 | pass |
| profit_by_product | positive | positive | ok | 1/1 | 0 | 984 / 150000 | pass |
| feed_audit | negative | negative | ok | 0/0 | 0 | 260 / 150000 | pass |
| feed_audit | positive | positive | ok | 2/2 | 0 | 1276 / 150000 | pass |
| paid_vs_ai_answers | negative | negative | ok | 0/0 | 0 | 899 / 150000 | pass |
| paid_vs_ai_answers | positive | positive | ok | 2/2 | 0 | 2225 / 150000 | pass |
| creative_fatigue | negative | negative | ok | 0/0 | 0 | 520 / 150000 | pass |
| creative_fatigue | positive | positive | ok | 2/2 | 0 | 1643 / 150000 | pass |
| customer_voice_copy | negative | negative | ok | 0/0 | 0 | 168 / 150000 | pass |
| customer_voice_copy | positive | positive | ok | 1/1 | 0 | 1148 / 150000 | pass |
| lifecycle_gaps | negative | negative | ok | 0/0 | 0 | 599 / 150000 | pass |
| lifecycle_gaps | positive | positive | ok | 3/3 | 0 | 1920 / 150000 | pass |
| budget_anomalies | negative | negative | ok | 0/0 | 0 | 1045 / 30000 | pass |
| budget_anomalies | positive | positive | ok | 3/3 | 0 | 3981 / 30000 | pass |
| incrementality_plan | negative | negative | ok | 0/0 | 0 | 160 / 150000 | pass |
| incrementality_plan | positive | positive | ok | 1/1 | 0 | 1136 / 150000 | pass |

## Running the live eval after handover

1. Set `ANTHROPIC_API_KEY` and `MCP_RUN_TOKEN_SECRET` (32+ characters).
2. Expose three ports of the machine that runs the harness on public HTTPS URLs (for example a Cloudflare tunnel): set `ACTIONS_MCP_PORT`, `WAREHOUSE_MCP_PORT`, `MOCKS_PORT` and the matching `ACTIONS_MCP_URL`, `WAREHOUSE_MCP_URL`, `MOCKS_BASE_URL`. The managed agents call these from Anthropic's network.
3. Point `TEST_DATABASE_URL` (or `DATABASE_URL`) at a Postgres 16 the harness may create throwaway databases in.
4. Run `AGENT_RUNTIME=managed pnpm eval` (or `pnpm --filter @citeladder/agents run eval -- --live`). The report prints to stdout; paste it under a "Managed runtime" heading here with the date.
5. If a check finds under 80 % of its expected fingerprints or raises an invalid Action, tune `packages/agents/<check>/instructions.md` (method steps, thresholds wording, what never to propose) and rerun only that check with `--check <check_key>`. Keep the fake run at 100 % after any instruction change.
