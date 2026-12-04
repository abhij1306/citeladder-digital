---
description: Build CiteLadder Digital end to end, unattended, following docs/10-plan.md. Resumes from docs/progress.md.
---

Build the whole product now, unattended, exactly as `CLAUDE.md` → "How to run the build" describes.

1. Read `CLAUDE.md`, then `docs/00-product.md`, `docs/01-architecture.md`, `docs/10-plan.md`, `docs/decisions.md`, `docs/progress.md`.
2. If any task in `docs/progress.md` is not `todo`, resume: re-run the gate of the last `done` task, then continue with the next unblocked task.
3. Work through every task in `docs/10-plan.md` in dependency order: delegate to the named subagent, run the gate yourself, get `reviewer` approval, commit to `main` as `T<ID>: <title>`, push, update `docs/progress.md`.
4. Run each milestone gate before starting the next milestone.
5. Never ask the owner a question. Decide, record in `docs/decisions.md`, continue.
6. Finish only when the final acceptance in `docs/10-plan.md` passes and `docs/HANDOVER.md` is written. Then post a short summary: what was built, what is mocked, how to install.

$ARGUMENTS
