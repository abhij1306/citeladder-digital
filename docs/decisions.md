# Decisions

Newest at the bottom. Agents append here during the build (date, decision, why, how to reverse).

| Date | Decision | Why | Reverse by |
| --- | --- | --- | --- |
| 2026-12-04 | Internal tool only; no client logins; behind Cloudflare Access | Owner decision | Add client auth later |
| 2026-12-04 | Full product scope in one unattended run | Owner decision | — |
| 2026-12-04 | All external platforms mocked during build; only `ANTHROPIC_API_KEY` provided | Owner decision; build must not depend on real accounts | Set real base URLs and connections after handover |
| 2026-12-04 | End state: repo + `deploy/install.sh` | Owner decision; Claude Code cloud sessions cannot host services | Add a deploy job later |
| 2026-12-04 | ~~Commit to `main` gated by task gate, reviewer and CI~~ Superseded below | Owner decision | — |
| 2026-12-04 | shadcn/ui on **Radix UI**, CiteLadder tokens; BoardUI as visual reference only | Owner decision | — |
| 2026-12-04 | Claude via Claude Managed Agents behind `AgentRuntime`; Claude Agent SDK fallback; FakeRuntime in CI | Matches CiteLadder; keeps CI deterministic | Swap runtime impl |
| 2026-12-04 | Scheduling and jobs in a `worker` service (BullMQ); n8n used only for customer flows | Testable in TypeScript; fewer moving parts than n8n-as-scheduler (earlier spec) | Move schedules to n8n |
| 2026-12-04 | Single UI: every daily task in the Console; engines' own UIs only via deep links for heavy editors; no iframes | Owner decision | — |
| 2026-12-04 | PostHog not self-hosted; GA4 via its MCP for analytics | PostHog self-host needs its own 16 GB VM | Add PostHog Cloud |
| 2026-12-04 | Metabase kept for internal ad-hoc analysis only; client-facing charts native | Interactive embedding is a paid Metabase feature | — |
| 2026-12-04 | Data-protection posture: client = fiduciary, Cube27 = processor; hashed contact keys for anything agents read | DPDP Act 2023 / Rules 2025 | — |
| 2026-12-04 | Git: one PR per PR-plan row (400 to 1,500 changed lines), squash-merged by its builder once CI is green; no direct commits to `main` | Owner decision; replaces commit-to-main | Change `CLAUDE.md` "One PR" |
| 2026-12-04 | One fresh builder subagent per PR, closed after merge; long-running thin orchestrator with `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE=50` | Owner decision; avoids long-running builders and wasted context | Edit `.claude/settings.json` |
| 2026-12-04 | One reviewer pass per PR (one re-check max); CodeAnt and SonarCloud findings fixed in one batched round per PR | Owner decision; credit control | — |
| 2026-12-04 | No comments in code; no `useEffect` (one `useLayoutEffect` hook in `packages/ui` for measured layout); enforced by `pnpm check:policy` | Owner decision | Edit `scripts/check-policy.mjs` |
| 2026-12-04 | Engineering rules in `docs/engineering-guidelines.md`; UI rules in `.claude/skills/design-head` | Owner decision | — |
| 2026-12-04 | **Mockups are content references, not visual designs.** `docs/design/mockups/` fix only the content of each screen: which facts, columns, labels, copy and demo numbers appear. Layout, composition and visual design are new and better, inspired by BoardUI (boardui.com: chart cards, dashboard density, calm surfaces), defined once in `docs/design/direction.md` (written in PR-03) and applied to every screen. Visual checks compare screens with `direction.md` and the design-head rules; numbers and labels still match the mockups | Owner decision: the mockups are not good designs to copy | Owner ruling |
| 2026-12-04 | Design-head owner rulings override the CiteLadder DS README where they differ: accent-filled primary buttons (AA-deep shade, subtle depth), other buttons soft control edge; weights 400/500/600; page title 20/28 regular display face; heading 16/24 semibold; spacing scale 2/4/8/12/16/24/32/48/64; controls 24/32/44, tabs 32, table head 36, rows 40; two text inks; hairlines as ink at ~10 % alpha; dark ground `#131211`, near-neutral greys; no em dashes in copy; Vibe as component reference | Owner rulings are newer than the DS README | Owner ruling |
| 2026-12-04 | Repository is public: no secrets, keys, tokens or real customer data in any commit; `.env*` stays ignored | Owner kept the repo public | Make the repo private |
| 2026-12-04 | Builders open PRs from `pr/<id>-<slug>` branches and squash-merge them once CI is green; branch protection on `main` requires the `checks` job | Owner approved | Edit branch protection |
| 2026-12-04 | `.claude/settings.json` deny rules are best-effort guards only; the real controls are branch protection on `main` (owner) and never having secrets in the repo or working tree | Bash is broadly allowed, so pattern denies cannot be complete | Narrow the Bash allow list |
