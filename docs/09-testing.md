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

For each screen, Playwright takes a screenshot of the demo client and the reviewer compares it with the matching mockup in `docs/design/mockups/` for content (columns, labels, numbers) and with `docs/design/direction.md` for layout and look. Store screenshots in `docs/screens/` at each milestone gate.

## Definition of done (every PR)

- Code + tests squash-merged to `main` through a PR; CI green (the aggregate `checks` job over the parallel CI jobs in `docs/07-infra-and-install.md`); `check:policy` clean; reviewer APPROVE; CodeAnt/Sonar findings fixed in one round.
- Gate command in `docs/10-plan.md` passes in the session.
- Reviewer approved.
- `docs/progress.md` updated; decisions recorded.
