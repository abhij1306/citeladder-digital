# Console design direction

The layout and look of every Console screen. Content (facts, columns, labels, copy) is in `docs/04-console-ui.md` and demo numbers are pinned by tests. Owner rulings in `docs/decisions.md` and the `design-head` skill (which also holds the review checklist) win where this file is silent or disagrees.

Every value below exists as a token or component in `packages/ui`. A screen picks components and fills slots; it never sets its own size, colour, padding or radius. Anything this file does not cover is recorded as "proposed, needs owner". Reference build: the `/ui` route (`pnpm exec playwright test e2e/ui-kit.spec.ts` writes screenshots to the ignored `test-results/screens/ui-kit/`).

## Principles

Inspired by BoardUI (boardui.com and its MIT repo): floating sidebar, chart cards with legend tiles, two-row stat cards, calm surfaces, dense tables, in-step skeleton sheen. Not taken: its blue accent, 24 px radius, pill buttons, icon tiles, chart gradients, multi-hue series. No Pro component is copied.

1. One value per role. Screens use components; components use tokens.
2. Numbers first. Every card leads with its figure or table; copy is one line.
3. Calm layers: ground, card, inset. Only the sidebar, menus and tooltips float.
4. Accent (Flare) means "this client, here": primary action fill, current nav item and tab, the client's chart series, the AI tint. Never a link, status or focus ring.
5. Status is a hue plus a glyph plus a word, always.

## Shell geometry

Tokens in `packages/ui/styles/theme.css`.

| Token | Value | Use |
| --- | --- | --- |
| `--shell-inset` | 8 px | Window edge to sidebar panel; top bar starts 8 px down |
| `--sidebar-width` | 232 px | Sidebar column ≥ 1280 px (panel 224 px) |
| `--sidebar-rail` | 56 px | Icon rail under 1280 px (column 64 px), by container query |
| `--topbar-height` | 56 px | Breadcrumbs over title, actions right |
| `--page-pad-inline` / `--page-pad-block` | 24 px (16 under 900) / 16 px | Main column padding |
| `--reading-width` | 1040 px | Reading pages: Actions, Action detail, skill report, Connections and agents, Admin |
| `--control-sm/md/lg` | 24 / 32 / 44 px | Buttons and inputs (32 default) |
| `--tab-height` | 32 px | Tabs |
| `--table-head` / `--table-row` | 36 / 40 px | Tables and list rows |

The document never scrolls; `<main>` is the scroller (`scrollbar-gutter: stable`). Data pages fill the main column. Gaps: 16 between cards, 32 above a titled group.

## Surfaces and colour

| Role | Light | Dark | Where |
| --- | --- | --- | --- |
| Ground | `#f4f4f4` | `#131211` | Behind everything |
| Card | `#ffffff` | `#1b1a19` | Cards, sidebar panel, secondary buttons |
| Inset | `#ececec` | `#242322` | Table head, legend tiles, hover, skeletons, current nav item |
| Overlay | `#ffffff` | `#242322` | Menus, tooltips (`shadow-pop`) |
| Hairline | ink 10 % | ink 10 % | Card edge, row rules, tab track |
| Soft control edge | ink 14 % ring | ink 14 % ring | Secondary buttons, search, filters |
| 3:1 line | `#858585` | `#747474` | Text inputs, checkboxes, radios, switches |
| Text inks | `#111111` / `#525252` | `#f4f4f4` / `#a6a6a6` | Primary and secondary; disabled = secondary at 60 % |
| Primary fill | `#b53a0c` + white | `#ff6a33` + `#111111` | Primary buttons only, faint top gradient, `shadow-primary` |
| AI tint | `#ffe6da` | `#3b1a0c` | AI summary banner, `ai` chip |

Dark cards carry a 1 px inset top highlight (white 5 %). `packages/ui/src/lib/theme.test.ts` checks text at 4.5:1 and marks at 3:1 in both themes.

## Type

Only through `Text` roles. Weights 400 and 500 only (`pnpm check:policy` refuses heavier).

| Role | Spec | Used for |
| --- | --- | --- |
| page-title | Instrument Sans 20/28 400 | `PageHeader` only |
| heading / subheading | 16/24 500 / 14/20 500 | Card, dialog, empty-state titles / groups in a card |
| body / label | 14/20 400 / 14/20 500 | Cells, KPI labels / buttons, tabs, nav, field labels |
| caption | 12/16 400 or 500 | Column heads, chips, meta, axis ticks |
| figure | 24/32 500 tabular | KPI and chart headline values |
| code | Geist Mono 13/20 | Ids, references, the "AI summary" label |

## Components

- **Page header**: breadcrumbs over the title with trailing meta ("1–30 Nov 2026 · vs Oct"); at most one primary action, identical on every tab; actions fold into a More menu before the title drops under `min(360px, 40%)`.
- **KPI row** (`KpiRow` + `Stat`): each figure its own card; two rows only (label with ⓘ hint holding period, basis and comparison; value with delta chip). No icon, sparkline or button. Columns = figure count (4 → 4/2/1). Unknown values render `Absence`, never 0.
- **Chart card**: title row with controls, optional figure row, 240 px plot (160 compact), legend tiles with figures on the inset fill. Series: `chart-1` Flare = the client or the true number, `chart-2` ink = total or comparison, `chart-3` grey = platform claim or previous period, `chart-4` = Other (dashed, labelled); at most three named series. Bars max 28 px with top radius 2; lines 2 px. Unknown = gap. Every chart has a text description with the same numbers.
- **Table**: flush in its card; identity column first (truncates with tooltip); numbers right-aligned tabular; chips last. A clickable row links from its identity cell; no "View" buttons. Wide tables set `minWidth`, scroll inside the card and fade the scrollable edge.
- **Action list**: table anatomy without a head: priority chip, title link, raiser, impact. Action detail: finding and evidence full width; reasoning and timeline beside the Proposed change, measurement and Decision cards (Approve primary, Edit amounts secondary, Decline ghost).
- **AI summary** (`AiSummary`): full width, AI tint, mono label, one sentence from `agent_runs.summary` and a link to its Actions. One per page; no button inside.
- **Chips and deltas**: 20 px, radius 2, flat, glyph then word. Priority High/Medium/Low = negative/warning/neutral; connection Healthy/Needs attention; campaign Live/Scheduled/Ended; creative Fresh/Tiring/Tired. Delta colour follows whether the change is good for the client; zero is "±0".
- **Tabs**: secondary ink; current tab ink with a 2 px Flare underline; counts in brackets ("To review (12)").
- **Buttons**: primary deep Flare fill; secondary card fill with the soft control edge; ghost without edge. One primary per view.
- **States**: loading = real cards at final size with `Skeleton` and the shimmer band (`aria-busy`); empty = `EmptyState` inside the card (what is true, what happens next, one action), never-filled collections hide filters and tabs; error = `ErrorState` inline with reference and Retry; absence = `Absence` with its reason; live work = one pulsing Flare dot.

## Screens

Order of cards per screen (content in `04`). Under 1280 px every multi-column row stacks in this order.

| Screen | Layout |
| --- | --- |
| Home | KPI row ×4; "AI found this week" (2/3) beside Running now (1/3); By channel table; Segments |
| Actions | Tabs with counts; KPI row ×4; ranked table (row is the link) |
| Action detail | AI finding; Evidence; reasoning and timeline (2/3) beside change, measurement, decision (1/3) |
| Revenue truth | AI summary; KPI row; claimed vs matched chart (2/3) beside orders with no campaign (1/3); by-channel table |
| Products | AI summary; KPI row; products by margin table; Upload cost sheet dialog |
| Creatives | AI summary; briefs from competitor gaps; creative card grid (3/2/1 columns); New ad draft |
| Ad draft | Brief; copy variants; visuals; ads with their creative score; Send for approval |
| Skills / report | Skill card grid and run history / reading page with answer, findings, evidence, Actions, caveats |
| Competitor ads | Weekly brief; filters; ad grid; right-hand detail drawer |
| Campaigns | Channel tabs with counts; week calendar; campaigns table with row More menu |
| Flow | Steps (2/3) beside results, step settings and results by step (1/3) |
| Contacts | KPI row; segments table; contacts table |
| Connections and agents | Data connections table; agents table with on/off and Run now |
| Admin | Tabs Clients, Users, Audit log |

## Responsive

1440 and 1366 as above; 1280 to 1024 sidebar rail and stacked rows; 900 and below 16 px padding, KPI rows two columns, tables scroll in their card; 390 and 320 one column, no sideways page scroll. Every screen's e2e test checks demo numbers and axe in both themes.

## Proposed, needs owner

Floating sidebar panel; `ink-secondary` instead of `ink-muted` (contrast on inset and AI tint); dark greys `#1b1a19` and `#242322`; dark primary Flare with ink text; priority chip tones. Listed in `docs/HANDOVER.md`.
