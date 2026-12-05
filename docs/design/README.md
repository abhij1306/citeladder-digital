# Design references

- `tokens.json` — the CiteLadder design system tokens (colours for light and dark, type scale, spacing, radius, shadows, controls, motion). Map them onto shadcn/ui CSS variables as described in `docs/04-console-ui.md`. The owner rulings in `.claude/skills/design-head/SKILL.md` override these tokens where they differ (buttons, type roles, spacing, dark ground); mockups stay the spec for content, columns, labels and numbers only.
- The screen mockup HTML files and design screenshots were removed (owner, 2026-12-05). Screen content is in `docs/04-console-ui.md`; demo numbers are pinned by tests; e2e screenshots go to the ignored `test-results/screens/`.

Dashboard reference: BoardUI (boardui.com) — look at its public chart cards and dashboard density for inspiration only. Do not copy its Pro components.
