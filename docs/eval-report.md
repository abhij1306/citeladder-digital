# Eval report

`pnpm eval` runs every installed check's scenarios (`packages/agents/<check>/scenarios/`). Quality bar in `docs/03-ai-layer.md`.

## Live (managed runtime)

2026-12-04: skipped: no key. `ANTHROPIC_API_KEY` was not set in the build session; instructions have not been tuned against a model yet (T028).

## Fake runtime (CI), 2026-12-04, PR-09

Runtime: fake. Scenarios passed: 10/10 (100 %). Expected fingerprints found: 8/8. Contract rejections: 0. Runs failed: 0; stopped at budget: 0.

| Check | Scenario | Kind | Status | Found | Rejections | Tokens / budget | Result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| revenue_truth | negative | negative | ok | 0/0 | 0 | 613 / 150000 | pass |
| revenue_truth | positive | positive | ok | 1/1 | 0 | 1448 / 150000 | pass |
| profit_by_product | negative | negative | ok | 0/0 | 0 | 172 / 150000 | pass |
| profit_by_product | positive | positive | ok | 1/1 | 0 | 984 / 150000 | pass |
| feed_audit | negative | negative | ok | 0/0 | 0 | 250 / 150000 | pass |
| feed_audit | positive | positive | ok | 2/2 | 0 | 1235 / 150000 | pass |
| paid_vs_ai_answers | negative | negative | ok | 0/0 | 0 | 843 / 150000 | pass |
| paid_vs_ai_answers | positive | positive | ok | 2/2 | 0 | 2101 / 150000 | pass |
| creative_fatigue | negative | negative | ok | 0/0 | 0 | 515 / 150000 | pass |
| creative_fatigue | positive | positive | ok | 2/2 | 0 | 1628 / 150000 | pass |

Fake tokens are estimated (characters / 4) and cost is 0.
