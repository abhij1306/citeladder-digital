# Design references

- `tokens.json` — the CiteLadder design system tokens (colours for light and dark, type scale, spacing, radius, shadows, controls, motion). Map them onto shadcn/ui CSS variables as described in `docs/04-console-ui.md`. The owner rulings in `.claude/skills/design-head/SKILL.md` override these tokens and the mockups' styling where they differ (buttons, type roles, spacing, dark ground); mockups stay the spec for content, columns, labels and numbers only.
- `mockups/*.dc.html` — the approved screen mockups, one file per screen. Each file is HTML with inline styles plus a `<script type="text/x-dc">` block whose `renderVals()` holds the demo data; `{{ name }}` placeholders and `<sc-for>` loops are filled from it. Treat the content (facts shown, column order, labels, copy and demo numbers) as the spec. Their layout and styling are **not** the design: the owner rated them poor. The design is `direction.md`, inspired by BoardUI. Ignore the `support.js` runtime and the `data-props` attribute.

| Mockup | Route |
| --- | --- |
| `Main.dc.html` | `/c/[client]` (Home) |
| `Actions.dc.html` | `/c/[client]/actions` |
| `ActionDetail.dc.html` | `/c/[client]/actions/[id]` |
| `Revenue.dc.html` | `/c/[client]/revenue` |
| `Products.dc.html` | `/c/[client]/products` |
| `Creatives.dc.html` | `/c/[client]/creatives` |
| `Campaigns.dc.html` | `/c/[client]/campaigns` |
| `Flow.dc.html` | `/c/[client]/flows/[id]` |
| `Contacts.dc.html` | `/c/[client]/contacts` |
| `Connections.dc.html` | `/c/[client]/settings` |

The mockups show the brand "Pluchi"; in the product use the demo client name **Demo Home Textiles** (`demo_home_textiles`). Product names in the mockups are fine to reuse as fictional demo products.

Dashboard reference: BoardUI (boardui.com) — look at its public chart cards and dashboard density for inspiration only. Do not copy its Pro components.
