# Design references

- `tokens.json`: the CiteLadder design system tokens (light and dark colours, type, spacing, radius, shadows, controls, motion), mapped onto shadcn/ui variables as described in `docs/04-console-ui.md`. Code reads it (`pnpm check:policy`). The owner rulings in `.claude/skills/design-head/SKILL.md` override it where they differ.
- `direction.md`: layout and look of every screen. Screen content is in `docs/04-console-ui.md`; demo numbers are pinned by tests; e2e screenshots go to the ignored `test-results/screens/`.
