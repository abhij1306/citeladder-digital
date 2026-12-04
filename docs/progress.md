# Progress

Each builder updates its PR's row inside its own PR before merging. A new session resumes from here.

**Current milestone:** M0
**Last updated:** 2026-12-04

| PR | Tasks | Status | PR URL | Merged | Date | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| PR-01 | T001, T002 | merged | https://github.com/abhij1306/citeladder-digital/pull/3 | yes | 2026-12-04 | pnpm + Turborepo scaffold, ESLint/Prettier/Vitest/Playwright, `pnpm gate`, dev stack `core` (postgres, redis, mocks) and Hono mock server skeleton. `eval`/`test:e2e` are green placeholders until their PRs. Branch protection set by owner. |
| PR-02 | T003, T004 | merged | https://github.com/abhij1306/citeladder-digital/pull/PRNUM | yes | 2026-12-04 | `packages/core` (domain enums, check defaults, limits, money/INR with lakh/crore, client-tz periods, Action zod + JSON Schema, AI domains, absence vocabulary, logger) and `packages/db` (Drizzle `core` schema + migration, `createClient`/`archiveClient` with schemas, `agent_ro_<client>` role, default checks, audit; idempotent seed of admin + demo client). |

Statuses: `todo`, `open` (PR exists), `merged`, `blocked`. Add rows as PRs open; the PR plan is in `docs/10-plan.md`.

## Blocked

None.

## Milestone gates

| Milestone | Status | Date | Notes |
| --- | --- | --- | --- |
| M0 | todo | | |
| M1 | todo | | |
| M2 | todo | | |
| M3 | todo | | |
| M4 | todo | | |
| M5 | todo | | |
| M6 | todo | | |
