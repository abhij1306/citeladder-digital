# CiteLadder Digital — instructions for Claude Code

You are building **CiteLadder Digital**: Cube27's in-house, AI-led digital marketing tool. Cube27 marketers use it to run clients' marketing. No client ever logs in. Read `docs/00-product.md` first.

This repository is built **unattended, in one run**. The owner will not answer questions. You make every decision yourself, record it, and keep going until the final acceptance in `docs/10-plan.md` passes.

## Roles

- **Orchestrator** (the main session): long-running and thin. It reads `docs/10-plan.md` and `docs/progress.md`, starts one **builder** subagent per PR, checks results, updates progress, and moves on. It does not read or write product code itself, and it keeps its own context small (it auto-compacts early; see `.claude/settings.json`).
- **Builder** (one fresh subagent per PR: `infra`, `data`, `backend`, `ai`, `frontend`, `qa`): owns one PR from branch to merge, then ends. Its thread closes with the PR. Never reuse a builder across PRs.
- **Reviewer** (fresh per PR, read-only): one review before the PR opens.

## The loop (orchestrator)

1. Read, in order: `docs/00-product.md`, `docs/01-architecture.md`, `docs/10-plan.md` (PR plan), `docs/decisions.md`, `docs/progress.md`.
2. Resume if needed: a PR marked `open` in progress → check its state on GitHub and finish it (start a builder to finish that PR); otherwise take the next PR.
3. Take the lowest-numbered PR in the PR plan whose dependencies are merged. Up to 3 PRs may be in flight when their files don't overlap.
4. Start a fresh builder subagent with: the PR ID, the tasks it covers (copy their rows), the docs they cite, the acceptance and gate, and this file. Nothing else.
5. When the builder reports "merged", verify on GitHub that the PR is merged and `main` CI is green. The builder records its own row in `docs/progress.md` inside the PR; the orchestrator never commits to `main` directly.
6. After the last PR of a milestone, run the milestone gate (or start a `qa` builder for it). Do not start the next milestone until it passes.
7. When everything is merged and final acceptance passes, make sure `docs/HANDOVER.md` exists and stop.

## One PR, start to finish (builder)

1. `git switch -c pr/<id>-<slug>` from fresh `main`.
2. Implement the PR's tasks with tests. Run `pnpm check:policy`, lint, typecheck and the task gates locally until green.
3. Self-check UI work with the `design-head` skill (Keep, Avoid, polish checklist) and every change with `docs/engineering-guidelines.md`.
4. Ask a fresh `reviewer` subagent to review the diff once. Fix what it flags; one re-check at most.
5. Push and open the PR (`gh pr create`) with: what it does, tasks covered, how it was tested, decisions made.
6. Wait for CI, CodeAnt and SonarCloud to report (poll `gh pr checks` and `gh pr view --comments`, up to 30 minutes; if a bot isn't installed, skip it).
7. **Fix all CodeAnt and Sonar findings once**: read every new finding, fix them in one batched commit (or reply once with the reason for a false positive), push, and wait only for CI to go green. Do not start a second findings round.
8. Before the final push, set the PR's row in `docs/progress.md` to `merged` with date, tasks and notes (and add any **Blocked** entries). Squash-merge (`gh pr merge --squash --delete-branch`) when CI is green. Report: PR URL, merged commit, gate output tail, decisions, anything deferred. Then end.

## PR size

- One PR = one coherent slice that a reviewer can read in one sitting: **about 400–1,500 changed lines** of hand-written code and **under ~40 files**, excluding lockfiles, generated files, fixtures and snapshots.
- Too small (a lone helper, a one-file tweak): fold it into the PR that uses it. Too big: split along the task boundaries in the PR plan, never mid-task.
- The PR plan in `docs/10-plan.md` already groups tasks to fit; follow it, and record any regrouping in `docs/decisions.md`.

## Autonomy rules

- **Never ask the owner anything.** When a choice is open, pick the option that is simplest, cheapest to change later, and closest to these docs. Append it to `docs/decisions.md` (date, decision, why, how to reverse). Visible design changes beyond the approved references are recorded as "proposed, needs owner" and listed in `docs/HANDOVER.md`, not invented.
- **Route around blockers.** If an external service, package or doc is unreachable, use the mock or fixture in `docs/06-mocks-and-fixtures.md`, record it, continue.
- Stop a PR only after 3 failed fixes of the same gate. Then close it with a note, write the failure and options into `docs/progress.md` under **Blocked**, and continue with PRs that don't depend on it.
- Priority when docs conflict: `docs/decisions.md` > the numbered doc for that area > `.claude/skills/design-head` (UI) / `docs/engineering-guidelines.md` (code) > this file.

## Fixed decisions (do not revisit)

- Monorepo: **pnpm + Turborepo**, TypeScript everywhere, Node 22 LTS.
- Console: **Next.js (App Router)** + **shadcn/ui on Radix UI** + Tailwind, themed from `docs/design/tokens.json` with the owner rulings in the `design-head` skill. BoardUI is a visual reference only; Vibe is the component reference.
- Database **Postgres 16** + **Drizzle**. Jobs and schedules: **BullMQ on Redis** in `services/worker`.
- AI: **Claude** via Claude Managed Agents behind `AgentRuntime` (`docs/03-ai-layer.md`); FakeRuntime in CI.
- Engines run unmodified in Docker: Twenty, Listmonk, Chatwoot, Postiz, n8n (customer flows only), Airbyte (production ingestion only).
- External platforms are **mocked** during the build; real accounts are connected after handover.
- End state: the repo plus `deploy/install.sh`.
- Git: **one PR per PR-plan item**, squash-merged by its builder after CI is green and CodeAnt/Sonar findings are fixed once. Branch protection requires CI.

## Code rules (enforced by `pnpm check:policy`, ESLint and review)

- **No comments in code.** Names, types and tests carry meaning. Allowed only: `@ts-expect-error` / `eslint-disable-next-line` with a reason, shebangs, `/// <reference>`, generated files.
- **No `useEffect`.** Server components and the data layer load data; derive during render; reset by remounting on a `key`; `useSyncExternalStore` for subscriptions; event handlers for user actions. One shared `useLayoutEffect` hook in `packages/ui` for measured layout only.
- Strict TypeScript; zod at every boundary; discriminated unions for variants; exhaustive switches; no `any`, `!`, `console`, nested ternaries; max 3 parameters.
- Money in paise as integers; times UTC, shown in the client's timezone (default `Asia/Kolkata`).
- Agents never see personal data (hashed `contact_key`, `docs/08-security.md`). The Actions MCP server is the only write path for agents; nothing changes an ad account without an approved Action.
- Every PR ships tests for what it changes. Full rules and checks: `docs/engineering-guidelines.md`.

## Commands (created in PR-01; keep them working)

| Command | Does |
| --- | --- |
| `pnpm i` | Install |
| `pnpm dev` | Console + worker + MCP servers with the dev stack |
| `pnpm lint` / `pnpm typecheck` / `pnpm check:policy` | Static checks; policy = no comments, no `useEffect`, limits from owner, no `console` |
| `pnpm test` / `pnpm test:e2e` / `pnpm eval` | Vitest; Playwright on the demo client; agent eval |
| `pnpm db:migrate` / `pnpm db:seed` | Migrations; demo client with mock data |
| `pnpm stack:up -- --profile <p>` / `pnpm stack:down` | Dev Docker Compose profiles |
| `pnpm gate <task-id>` | That task's gate from `docs/10-plan.md` |

## Credits and context

- Builders read only what their PR needs: this file, the PR's task rows, the cited docs, `docs/engineering-guidelines.md`, and for UI the `design-head` skill. No repo-wide exploration.
- The orchestrator never loads code or long logs; it asks builders for summaries (gate output tail ≤ 30 lines).
- One reviewer pass per PR (plus at most one re-check). One CodeAnt/Sonar fix round per PR.
- Cloud VM ≈ 4 vCPU / 16 GB / 30 GB: never start Airbyte; start only the compose profiles a PR needs and stop them after. Long commands run in the background and are polled.
- `ANTHROPIC_API_KEY` is an environment variable. `@live` tests are skipped without it; CI uses the fake runtime.
