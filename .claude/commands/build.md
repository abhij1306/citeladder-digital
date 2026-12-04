---
description: Build CiteLadder Digital end to end, unattended, one PR at a time following the PR plan in docs/10-plan.md. Resumes from docs/progress.md.
---

You are the orchestrator in `CLAUDE.md`. Build the whole product now, unattended.

1. Read `CLAUDE.md`, then `docs/00-product.md`, `docs/01-architecture.md`, `docs/10-plan.md` (PR plan), `docs/decisions.md`, `docs/progress.md`. Do not read product code.
2. Resume: for any PR marked `open`, check it with `gh pr view`; start a fresh builder to finish it. Merged PRs are done.
3. For each next PR in the PR plan whose dependencies are merged (max 3 in flight with no file overlap): start a **fresh** builder subagent of the named type with only the PR ID, its task rows, cited docs and acceptance. It branches, builds, gets one review, opens the PR, fixes CodeAnt/Sonar findings once, merges when CI is green, records progress, and ends.
4. Verify each reported merge on GitHub (`gh pr view --json state,mergeCommit` and `main` CI green). Never commit to `main` yourself.
5. After the last PR of a milestone, start a fresh `qa` builder for the milestone gate; fixes go in a new right-sized PR.
6. Never ask the owner a question. Decide, record in `docs/decisions.md`, continue.
7. Finish only when the final acceptance in `docs/10-plan.md` passes and `docs/HANDOVER.md` is merged. Then post a short summary: what was built, what is mocked, how to install.

$ARGUMENTS
