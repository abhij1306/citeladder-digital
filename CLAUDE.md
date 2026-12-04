# CiteLadder Digital — instructions for Claude Code

You are building **CiteLadder Digital**: Cube27's in-house, AI-led digital marketing tool. Cube27 marketers use it to run clients' marketing. No client ever logs in. Read `docs/00-product.md` first.

This repository is built **unattended, in one run**, by you (the orchestrator) and the subagents in `.claude/agents/`. The owner will not answer questions during the run. You make every decision yourself, record it, and keep going until the final acceptance in `docs/10-plan.md` passes.

## How to run the build

1. Read, in order: `docs/00-product.md`, `docs/01-architecture.md`, `docs/10-plan.md`, `docs/decisions.md`, `docs/progress.md`.
2. If `docs/progress.md` shows work in progress, **resume**: re-run the gate for the last task marked `done` and continue from the next task. Never redo finished tasks unless their gate now fails.
3. Loop until every task in `docs/10-plan.md` is `done` and the final acceptance passes:
   1. Pick the lowest-numbered task whose dependencies are all `done`.
   2. Delegate it to the subagent named in the task (Task tool), passing: the task ID, its spec text, the docs it cites, and its acceptance criteria. Independent tasks may run in parallel (at most 3 subagents at once).
   3. When the subagent reports back, run the task's gate commands yourself. Never trust a report without running the gate.
   4. Ask the `reviewer` subagent to review the diff against the task spec and `docs/` rules. Fix what it flags (send back to the implementing subagent) until it approves.
   5. Commit to `main` with a message `T<ID>: <title>`, push, and update `docs/progress.md` (status, date, gate result, notes).
4. At each milestone end, run the milestone gate in `docs/10-plan.md` (full test suite, e2e, `docker compose` smoke test). Do not start the next milestone until it passes.
5. When everything is done, write `docs/HANDOVER.md` (what was built, how to install, what is mocked, known limits) and stop.

## Autonomy rules

- **Never ask the owner anything.** When a choice is open, pick the option that is simplest, cheapest to change later, and closest to these docs. Append it to `docs/decisions.md` (date, decision, why, how to reverse).
- **Never stop for a blocker you can route around.** If an external service, package or doc is unreachable, use the mock or fixture defined in `docs/06-mocks-and-fixtures.md`, record it, and continue.
- Stop only if the same gate fails 3 times after 3 different fixes. Then write the failure, what you tried and the options into `docs/progress.md` under **Blocked**, and continue with every task that does not depend on it.
- Keep `docs/progress.md` current after every task. It is the only way a new session resumes if this one ends.
- Do not change product scope. If the docs conflict, the priority is: `docs/decisions.md` > the numbered doc for that area > this file.

## Fixed decisions (do not revisit)

- Monorepo: **pnpm + Turborepo**, TypeScript everywhere, Node 22 LTS.
- Console: **Next.js (App Router)** + **shadcn/ui on Radix UI** + Tailwind, themed with the CiteLadder tokens in `docs/design/tokens.json`. BoardUI (boardui.com, free MIT tier) is a **visual reference only** for dashboard and chart cards; do not copy Pro components.
- Database: **Postgres 16** with **Drizzle**. Queues and schedules: **BullMQ on Redis** in the `worker` service.
- AI: **Claude** via Claude Managed Agents behind the `AgentRuntime` interface (`docs/03-ai-layer.md`), with a deterministic fake runtime for CI.
- Open-source engines run unmodified in Docker: Twenty, Listmonk, Chatwoot, Postiz, n8n (customer flows only), Airbyte (production ingestion only).
- External platforms (Shopify, Google Ads, Meta, WhatsApp Cloud API, CiteLadder) are **mocked** during the build. Real accounts are connected after handover.
- End state: the repo plus `deploy/install.sh`, which brings the stack up on a fresh Ubuntu host behind Cloudflare Tunnel.
- Git: commit straight to `main`, only after the task gate and reviewer pass. CI must stay green.

## Engineering rules

- Every task ships with tests. No task is `done` without its gate passing.
- Strict TypeScript (`strict: true`, no `any` without a comment saying why). ESLint + Prettier clean.
- Money in paise as integers. Times stored in UTC, shown in the client's timezone (default `Asia/Kolkata`).
- Agents never see personal data: contact identifiers are hashed in the `c_<client>` schemas (`docs/08-security.md`).
- The Actions MCP server is the only write path for AI agents. Nothing changes an ad account without an approved Action.
- Copy follows `docs/04-console-ui.md` → Content rules: sentence case, numbers over adjectives, no emoji, no exclamation marks.
- Keep files small and named for what they do. Prefer deleting code to adding flags.

## Commands (create these in T001 and keep them working)

| Command | Does |
| --- | --- |
| `pnpm i` | Install |
| `pnpm dev` | Console + worker + Actions MCP with the dev compose stack |
| `pnpm lint` / `pnpm typecheck` | Static checks |
| `pnpm test` | Unit and integration tests (Vitest) |
| `pnpm test:e2e` | Playwright against the seeded demo client |
| `pnpm db:migrate` / `pnpm db:seed` | Migrations; demo client with mock data |
| `pnpm stack:up` / `pnpm stack:down` | Dev Docker Compose (Postgres, Redis, mocks, chosen engines) |
| `pnpm gate <task-id>` | Runs that task's gate from `docs/10-plan.md` |

## Cloud session notes

- The VM has about 4 vCPU, 16 GB RAM, 30 GB disk. Never start Airbyte in the session. Start only the engines a task needs (`pnpm stack:up -- --profile <name>`).
- Long commands: run in the background and poll; a foreground command times out after 10 minutes.
- `ANTHROPIC_API_KEY` is an environment variable on the cloud environment. Tests that need real Claude calls are tagged `@live` and skipped when the key is missing; CI uses the fake runtime.
