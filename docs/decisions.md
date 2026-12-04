# Decisions

Newest at the bottom. Agents append here during the build (date, decision, why, how to reverse).

| Date | Decision | Why | Reverse by |
| --- | --- | --- | --- |
| 2026-12-04 | Internal tool only; no client logins; behind Cloudflare Access | Owner decision | Add client auth later |
| 2026-12-04 | Full product scope in one unattended run | Owner decision | — |
| 2026-12-04 | All external platforms mocked during build; only `ANTHROPIC_API_KEY` provided | Owner decision; build must not depend on real accounts | Set real base URLs and connections after handover |
| 2026-12-04 | End state: repo + `deploy/install.sh` | Owner decision; Claude Code cloud sessions cannot host services | Add a deploy job later |
| 2026-12-04 | Commit to `main` gated by task gate, reviewer and CI | Owner decision | Switch to PRs |
| 2026-12-04 | shadcn/ui on **Radix UI**, CiteLadder tokens; BoardUI as visual reference only | Owner decision | — |
| 2026-12-04 | Claude via Claude Managed Agents behind `AgentRuntime`; Claude Agent SDK fallback; FakeRuntime in CI | Matches CiteLadder; keeps CI deterministic | Swap runtime impl |
| 2026-12-04 | Scheduling and jobs in a `worker` service (BullMQ); n8n used only for customer flows | Testable in TypeScript; fewer moving parts than n8n-as-scheduler (earlier spec) | Move schedules to n8n |
| 2026-12-04 | Single UI: every daily task in the Console; engines' own UIs only via deep links for heavy editors; no iframes | Owner decision | — |
| 2026-12-04 | PostHog not self-hosted; GA4 via its MCP for analytics | PostHog self-host needs its own 16 GB VM | Add PostHog Cloud |
| 2026-12-04 | Metabase kept for internal ad-hoc analysis only; client-facing charts native | Interactive embedding is a paid Metabase feature | — |
| 2026-12-04 | Data-protection posture: client = fiduciary, Cube27 = processor; hashed contact keys for anything agents read | DPDP Act 2023 / Rules 2025 | — |
