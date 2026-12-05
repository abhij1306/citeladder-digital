# 09 — Testing

| Layer | Tool | What | Runs |
| --- | --- | --- | --- |
| Unit | Vitest | Matching rules, money/time utils, Action validation rules, threshold logic, view SQL (against a test DB) | Every PR |
| Integration | Vitest + Testcontainers or compose `core` | Worker jobs end to end on fixtures; actions-mcp; warehouse-mcp isolation | Every PR |
| Contract | Vitest | Each adapter against the real engine container (profile) or recorded fixtures | Every PR (fixtures); nightly (containers) |
| Agent eval | `pnpm eval` | Each check's scenarios; FakeRuntime 100 %; managed runtime quality bar in `docs/03-ai-layer.md` | Every PR (fake); per milestone (`@live`) |
| E2E | Playwright + axe | Every screen renders with the demo client; approve → execute → measure; decline with reason; campaign schedule; flow param edit; client switcher isolation | Every PR |
| Install | Docker-in-Docker / fresh Ubuntu container | `install.sh --non-interactive` then smoke test | Nightly + final acceptance |

## Visual check

For each screen, Playwright takes a screenshot of the demo client into `test-results/screens/` (ignored, never committed); the reviewer checks content against `docs/04-console-ui.md` and the pinned demo numbers, and layout and look against `docs/design/direction.md`.

## Definition of done (every PR)

- Code and tests squash-merged to `main` through a PR with CI green (the aggregate `checks` job over the parallel CI jobs) and `check:policy` clean.
- The task's gate (`pnpm gate <id>`) passes; one reviewer pass; CodeAnt and Sonar findings fixed in one round.
- `docs/progress.md` row added; new decisions appended to `docs/decisions.md`.
