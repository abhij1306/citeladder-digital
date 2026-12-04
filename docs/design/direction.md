# Console design direction

The look of every Console screen. Mockups in `docs/design/mockups/` fix **content** (facts, columns, labels, copy, demo numbers). This file fixes **layout and look**. Owner rulings in `docs/decisions.md` and the `design-head` skill win where this file is silent or disagrees.

Every value below already exists as a token or component in `packages/ui`. A screen picks components and fills slots; it never sets its own size, colour, padding or radius. If a screen needs something this file does not cover, record it in `docs/decisions.md` as "proposed, needs owner".

Reference build: the `/ui` route in `apps/console` (screenshots at the end).

## 1. What we took from BoardUI

Studied: boardui.com (marketing, finance and home dashboard templates; stat cards; revenue and orders chart cards; data table) and the free MIT repo `BoardUI/boardui` (README, `AGENTS.md`, `theme.css`, table, tabs and skeleton sources). No Pro component or source was copied.

| BoardUI trait | Console version |
| --- | --- |
| Floating sidebar: a rounded panel inset from the window edge, lifted with a soft shadow | Sidebar panel inset 8 px, radius 8, card surface, `shadow-float` |
| Chart card: small label, one headline figure with a delta chip, period control top right, plot, then a row of legend tiles carrying figures | `ChartCard`: title row, optional figure row, plot, legend tiles on the inset fill |
| Stat cards: label, big value, delta chip | `Stat`: two rows only (owner rule), no icon tile |
| Calm surfaces: one ground, one card fill, one inset fill; quiet hairlines | Ground `paper`, card `surface`, inset `surface-sunken`; hairline = ink at 10 % |
| Dense tables with a filled head row and quiet chips | 36 px head on the inset fill, 40 px rows, flat chips with glyph and word |
| Skeleton sheen sweeping all blocks in step | `Skeleton` with the shimmer band from the design-head skill |

Not taken: BoardUI's blue accent, 24 px card radius, pill buttons and chips, bold icon tiles, gradients on charts, multi-hue series. Our accent is Flare and marks only "this client, here".

## 2. Principles

1. One value per role. Screens use components; components use tokens.
2. Numbers first. Every card leads with the figure or table it exists for; copy is one line.
3. Calm layers: ground, card, inset. Nothing floats except the sidebar, menus and tooltips.
4. Accent means this client here: primary action fill, current nav item, current tab, the client's chart series, the AI tint. Nothing else.
5. Status is a hue plus a glyph plus a word, always.

## 3. Shell geometry

Tokens live in `packages/ui/styles/theme.css`.

| Token | Value | Use |
| --- | --- | --- |
| `--shell-inset` | 8 px | Gap between the window edge and the sidebar panel; the top bar starts 8 px down too |
| `--sidebar-width` | 232 px | Sidebar column at ≥ 1280 px (panel is 224 px wide) |
| `--sidebar-rail` | 56 px | Panel width under 1280 px (column 64 px); labels become screen-reader text |
| `--topbar-height` | 56 px | Page header row (breadcrumbs above the title, actions right) |
| `--page-pad-inline` | 24 px (16 px under 900 px) | Main column side padding |
| `--page-pad-block` | 16 px | Gap from top bar to first row; 64 px reserved at the bottom |
| `--reading-width` | 1040 px | Centred column for reading pages |
| `--control-sm/md/lg` | 24 / 32 / 44 px | Buttons and inputs |
| `--tab-height` | 32 px | Tabs |
| `--table-head` / `--table-row` | 36 / 40 px | Tables and list rows |

```
┌─8─┬────────────── 224 ──────────────┬─24─┬──────────────── main column (fills) ───────────────┬─24─┐
│   │ ┌───────────────────────────────┐│    │ Client / Group                                     │    │  y 8
│   │ │ [D] Demo Home Textiles     ⇅  ││    │ Page title  meta (caption)       [Secondary][Prim] │    │  56 px top bar
│   │ │     8 clients                 ││    ├────────────────────────────────────────────────────┤    │
│   │ │ ⌂ Home                        ││    │ 16                                                 │    │
│   │ │ ⚡ Actions                (12) ││    │ AI summary banner (if the screen has one)          │    │
│   │ │ Insights                      ││    │ KPI row                                            │    │
│   │ │ ▣ Revenue truth   ← current   ││    │ cards …   (main is the only scroller,              │    │
│   │ │ …                             ││    │            scrollbar-gutter: stable)               │    │
│   │ └───────────────────────────────┘│    │                                                    │    │
└───┴──────────────────────────────────┴────┴────────────────────────────────────────────────────┴────┘
```

- The client switcher row (40 px, panel top 8 + padding 8) and the top bar (56 px from y 8) share their centre line at y 36.
- The document never scrolls (`h-dvh`, `overflow: hidden`); `<main>` is the positioned scroller.
- Under 1280 px the grid track shrinks to 64 px and the panel becomes an icon rail by container query; nothing else moves.
- Data pages fill the main column. Reading pages (Actions, Action detail, Connections and agents, admin) centre a 1040 px column, top bar included.
- Gaps: 16 between cards and rows of cards, 32 above a titled group of cards.

## 4. Surfaces, edges, colour

| Role | Light | Dark | Where |
| --- | --- | --- | --- |
| Ground `--background` | `#f4f4f4` | `#131211` | Window behind everything |
| Card `--card` | `#ffffff` | `#1b1a19` | Cards, sidebar panel, secondary buttons |
| Inset `--muted` | `#ececec` | `#242322` | Table head, legend tiles, hover, skeleton blocks, current nav item |
| Overlay `--popover` | `#ffffff` | `#242322` | Menus, tooltips (with `shadow-pop`) |
| Hairline `--border` | ink 10 % | ink 10 % | Card edge, row rules, tab track |
| Soft control edge | ink 14 % ring | ink 14 % ring | Secondary buttons, search, filters (`shadow-control`) |
| 3:1 line `--input` | `#858585` | `#747474` | Text inputs, checkboxes, radios, switches only |
| Text inks | `#111111` / `#525252` | `#f4f4f4` / `#a6a6a6` | Primary and secondary ink; disabled = secondary at 60 % |
| Primary fill | `#b53a0c` + white | `#ff6a33` + `#111111` | Primary buttons only, with faint top gradient and `shadow-primary` |
| AI tint `--accent-soft` | `#ffe6da` | `#3b1a0c` | AI summary banner, `ai` chip |

Dark cards and floating parts carry a 1 px inset top highlight (white 5 %). The contrast suite in `packages/ui/src/lib/theme.test.ts` checks every ink and status pair at 4.5:1 and marks at 3:1 in both themes.

## 5. Type

Only through `Text` roles (`packages/ui/src/components/text.tsx`) or the components that embed them.

| Role | Spec | Used for |
| --- | --- | --- |
| page-title | Cal Sans 20/28 400 | `PageHeader` title only |
| heading | 16/24 600 | Card, dialog, empty-state titles |
| subheading | 14/20 600 | Groups inside a card |
| body | 14/20 400 | Cells, list rows, KPI labels (secondary ink) |
| label | 14/20 500 | Buttons, tabs, nav, field labels, emphasis |
| caption | 12/16 400 or 500 | Column heads, chips, card meta, axis ticks, help |
| figure | 24/32 600 tabular | KPI and chart headline values |
| code | Geist Mono 13/20 | Ids, references, template names, the "AI summary" label |

## 6. Components

### Page header (`PageHeader`)
56 px. Left: breadcrumbs (caption, secondary, chevrons 12 px) over the title (page-title) with trailing meta (caption, secondary, e.g. "1–30 Nov 2026 · vs Oct"). Right: page actions, at most one primary, identical on every tab. Title keeps `min(360px, 40%)` before actions fold into a More menu.

### KPI row (`KpiRow` + `Stat`)
Each figure is its own card, 16 padding, gap 16.
```
┌──────────────────────────────┐
│ Attributed revenue  ⓘ        │  body, secondary ink; ⓘ tooltip holds period, basis, comparison
│ ₹4.8L  [↑ 18%]               │  figure 24/32; delta chip on the same line
└──────────────────────────────┘
```
No icon tile, no third row, no sparkline, no button. The mockups' second line ("214 orders · ↑ 18% vs Oct") splits into the delta chip and the ⓘ hint. Columns = figure count (4 → 4 / 2 / 1; 3 → 3 / 1). Unknown values render `Absence`, never 0.

### Chart card (`ChartCard` + `@citeladder/ui/chart`)
```
┌────────────────────────────────────────────────────────┐
│ Title  meta                               [Period ▾]   │  heading + caption; controls 32 px
│ ₹6.1L [↑ 8%]  basis                                    │  optional figure row
│ ┊ plot, 240 px (160 px for compact cards)              │  Recharts via ChartFrame
│ ┊ y ticks caption, horizontal dashed grid only          │
│ ┌──────────────┐ ┌──────────────┐                      │
│ │■ Series      │ │■ Series      │  legend tiles: inset fill, swatch, label, figure
│ │  ₹6.1L       │ │  ₹4.8L       │
│ └──────────────┘ └──────────────┘                      │
└────────────────────────────────────────────────────────┘
```
- Series: `chart-1` Flare is the client or the true number (matched revenue, this client's CTR); `chart-2` ink is a total or comparison; `chart-3` grey is a platform claim or a previous period; `chart-4` is "Other", dashed or hatched and labelled. Never more than three named series.
- Bars radius 2 on the top corners only, max 28 px wide, 2 px apart in a group. Lines 2 px, no dots except the hovered one.
- Unknown values are `null` (a gap), never 0. Ticks: ₹ with Indian grouping and L/K suffixes; `₹0` at the base.
- Every chart has a one-paragraph text description (`description`, rendered as `figcaption`) with the same numbers.
- Tooltip on the overlay surface, caption size, values formatted like the legend.

### Table (`Table` family)
```
┌ Card ──────────────────────────────────────────────────┐
│ Title  meta                        [Search] [Filter ▾] │  card head row, 16 padding
├────────────────────────────────────────────────────────┤
│ Channel                Spend   Orders   Revenue  Status│  36 px, inset fill, caption 500 secondary
│ Meta ads             ₹78,000       96     ₹2.1L  [chip]│  40 px rows, hairline rules
└────────────────────────────────────────────────────────┘
```
- Table sits flush in its card (no side padding beyond 16 on the first and last cells).
- Identity column first, takes the spare width, truncates with a tooltip; numbers right-aligned, tabular; chips in the last column.
- A clickable row puts a `TableRowLink` on its identity cell (whole row is the hit area, underline on hover/focus only). No "View" or "Review" buttons in rows.
- Tables with more columns than fit set `minWidth` (sum of column floors) and scroll inside the card.

### Action row and Action card
Home "AI found this week" and any short Action list use the table anatomy without a head:
`[priority chip] Action title (row link) · check name (secondary) · impact (right, 500 tabular)`.
Action detail uses cards: an AI finding card (AI tint banner style at the top: mono "AI finding" label, priority chip, check · runtime · run time caption, the finding paragraph), an Evidence table card with a caption "Sources: …" under the table, a numbered reasoning list card, and a right-hand decision column of three cards: Proposed change (label/value rows with "→"), How we will measure it, Decision (note field 3:1 edge, Approve primary, Edit amounts secondary, Decline ghost, help text under the buttons).

### AI summary banner (`AiSummary`)
Full-width, `accent-soft` fill, radius 8, 12 × 16 padding. Row 1: accent dot, mono "AI summary" label, caption meta (check name and last run). Row 2: the one sentence from `agent_runs.summary`, then an underlined link to its Actions ("Review Action", "See Actions"). Never two banners on a page; never a button inside.

### Status chips and deltas (`Badge`, `Delta`)
20 px high, radius 2, 8 px side padding, caption 500, soft fill with the status ink, glyph 12 px, then the word. Flat, no shadow.

| Content | Tone |
| --- | --- |
| Priority High / Medium / Low | negative / warning / neutral |
| Connection Healthy / Needs attention / other | positive / negative / neutral |
| Campaign or flow Live / Scheduled / Ended | positive / info / neutral |
| Creative Fresh / Tiring / Tired | positive / warning / negative |
| Over-claim above 0 / 0 / not reported | warning / positive / "—" |
| WhatsApp template approval Approved / Pending / Rejected | positive / info / negative |
| Products "AI says" (Push, Hold, Fix listing, Reprice, Pause ads) | ai, with the verb as the word |

Deltas: arrow glyph, the change, screen-reader word ("Up", "Down"). Colour follows whether the change is good for the client (spend up is not green). Zero is "±0" with its unit, neutral.

### Tabs (`Tabs`)
32 px, label 14/20 500, secondary ink; current tab ink with a 2 px Flare underline on the hairline track. Counts in brackets ("To review (12)"). Arrows, Home, End move; PageDown does nothing. Tabs sit on the page's first row under the top bar, or inside a card head.

### Buttons (`Button`)
Primary: deep Flare fill, white label (light) / Flare fill, ink label (dark), faint top gradient, `shadow-primary`. Secondary: card fill and soft control edge. Ghost: no edge. Heights 24 / 32 / 44, 32 default. One primary per view.

### States
- **Loading**: the real cards at final size with `Skeleton` blocks (inset fill, radius 4, ≥ 12 px) and the shimmer band; tables use `SkeletonRows` with real column count and 40 px rows. Frame `aria-busy`; announce only the verb after 300 ms.
- **Empty** (`EmptyState`): inside the card that would hold the data, centred, max 480 px: heading, one sentence of what is true and what happens next, one action. A never-filled collection hides its filters, counts and tabs.
- **Error** (`ErrorState`): inline where the data would be: negative dot, what failed, mono reference, Retry (secondary) and Copy reference (ghost). Shell and tabs stay usable.
- **Absence**: `Absence` from `packages/core/format.ts` renders "—" with its reason (not measured, not connected, not set, not applicable, unavailable).
- **Live work**: one small Flare dot pulsing its opacity next to the agent or run name.

## 7. Screens

Content per screen comes from its mockup (names in brackets). Demo client: Demo Home Textiles. Widths below are at 1440 × 900; under 1280 every multi-column row stacks in the order written.

### Home `/c/[client]` (Main), data page
```
PageHeader  Home   meta "1–30 Nov 2026 · vs Oct"         [Share report] [New campaign]
KpiRow ×4   Attributed revenue ₹4.8L (↑ 18%) · Spend ₹1.26L · Return on spend 3.8× · New contacts 1,240
┌ AI found this week  "12 to review, est. +₹82,000 a month"  [Review all] ┐ ┌ Running now ─────────┐
│ 3 Action rows: chip · title · check · impact                             │ │ 5 rows: channel chip │
└───────────────────────────── 2/3 ────────────────────────────────────────┘ │ · name · revenue     │
                                                                             └──────── 1/3 ─────────┘
┌ By channel  "November · last-click on UTM or coupon" ─────────────────────────────────────────────┐
│ Channel | Spend | Reach or sent | Clicks | Orders | Revenue | Return | Runs on  (6 rows)           │
└───────────────────────────────────────────────────────────────────────────────────────────────────┘
┌ Segments "Built from Shopify orders and opt-ins"  5 rows: name · count · [Send] (ghost, sm) ──────┐
```
KPI hints carry the mockup's second lines ("214 orders", "Ads plus message fees", "Revenue ÷ spend", "Opted in to email or WhatsApp"). The "Sample data" note becomes the page meta caption while the client is the demo client.

### Actions `/c/[client]/actions` (Actions), reading page, 1040 px
```
PageHeader  Actions   meta "Last run 4 Dec, 06:00 IST · 9 checks"             [Run checks now]
Tabs  To review (12) | Approved, measuring (7) | Verified (19) | Declined (5)
KpiRow ×4   Open Actions 12 · Estimated impact +₹82,000 · Accepted last 30 days 75% · Verified gain +₹41,000
┌ To review  "Ranked by estimated monthly impact" ──────────────────────────────────────────────────┐
│ Action (row link) | Check | Priority (chip) | Est. impact / month | Evidence (secondary, truncates)│
└───────────────────────────────────────────────────────────────────────────────────────────────────┘
```
The mockup's "Review" column is dropped: the row is the link. KPI hints: "5 high, 5 medium, 2 low", "Per month, if all approved", "30 of 40 reviewed", "Measured after approval, Nov".

### Action detail `/c/[client]/actions/[id]` (ActionDetail), reading page, 1040 px
```
PageHeader  crumbs Client / Actions   title = Action title
┌ AI finding [High]  caption "Revenue truth check · Claude via Managed Agents · 4 Dec, 06:00 IST" ┐ ┌ Proposed change ┐
│ finding paragraph                                                                              │ │ Meta ₹38,000 →  │
└────────────────────────────────────────── 2/3 ─────────────────────────────────────────────────┘ │ ₹23,000 …       │
┌ Evidence  table: Campaign | Spend | Orders claimed | Orders in Shopify | Matched revenue |      ┐ ├ How we measure ┤
│ Return on matched | Lost to budget   + "Sources: …" caption                                    │ │ Window, Metric, │
└────────────────────────────────────────────────────────────────────────────────────────────────┘ │ Guardrail       │
┌ Why the agent thinks so  numbered list (4) ┐                                                      ├ Decision ───────┤
┌ Timeline  action_events, newest first, caption times ┐                                           │ note, buttons   │
                                                                                                    └──── 1/3 ───────┘
```
Decision buttons: Approve (primary), Edit amounts (secondary), Decline (ghost); the executor note sits under them in caption.

### Revenue truth `/c/[client]/revenue` (Revenue), data page
Exactly the `/ui` route's upper half: AiSummary · KpiRow (Shopify revenue ₹9.6L, Matched to a campaign ₹4.8L, Claimed by platforms ₹6.1L, Double-claimed 38 orders) · row of ChartCard "Claimed vs matched revenue" (2/3; grouped bars per channel, grey claim, Flare matched, legend tiles with totals) and "Orders with no campaign" list card (1/3; source · orders · revenue) · "By channel" table (Channel | Claimed orders | Matched orders | Also claimed elsewhere | Over-claim chip). Meta: "1–30 Nov 2026 · 7-day click window".

### Products `/c/[client]/products` (Products), data page
```
PageHeader  Products  meta "Nov 2026 · margin from Shopify cost price"          [Upload cost sheet]
AiSummary   "Two bed cover sets earn ₹1.07L … 3 Actions raised."  link "See Actions"
KpiRow ×4   Margin after ads ₹2.7L · Loss-making after ads 2 · Low stock with ads on 1 · Price mismatches 3
┌ Products by margin after ads ──────────────────────────────────────────────────────────────────────┐
│ Product (identity, 60-char names truncate) | MRP | Units | Revenue | Ad spend | Margin after ads   │
│ | Stock | Returns | AI says (ai chip)          negative margins in negative ink with "−"           │
└────────────────────────────────────────────────────────────────────────────────────────────────────┘
```
Upload cost sheet opens a dialog (file field, template link, result summary).

### Creatives `/c/[client]/creatives` (Creatives), data page; cards are an owner choice
```
PageHeader  Creatives  meta "Last 14 days · Meta, YouTube, WhatsApp, email"   [Draft a creative brief]
AiSummary
Grid of creative cards, 3 columns (2 under 1280, 1 under 900):
┌──────────────────────────────────────┐
│ Gifting reel v2            [Tired]   │  heading + chip
│ Video · 15s · Meta, YouTube          │  caption, secondary
│ ▇▇▇▆▆▅▅  14-day CTR bars, 64 px      │  ChartCard compact: chart-1 bars; Tired bars in negative
│ Click rate, 14 days   2.2% → 1.3%    │  label/value rows, tabular
│ Spend                 ₹31,000        │
│ AI note: Retire on both channels…    │  body on the inset fill, mono "AI note" label
└──────────────────────────────────────┘
```

### Campaigns `/c/[client]/campaigns` (Campaigns), data page
```
PageHeader  Campaigns                                   [Calendar view] [New campaign]
Tabs  All (14) | Ads (4) | Email (4) | WhatsApp (3) | Social (3)
┌ This week  "30 Nov – 6 Dec 2026" ─────────────────────────────────────────────────────────────────┐
│ 7 day columns (Mon 30 … Sun 6): caption day head, items as inset tiles "channel chip · title";     │
│ an empty day shows nothing                                                                         │
└────────────────────────────────────────────────────────────────────────────────────────────────────┘
┌ All campaigns  "Last 30 days" ─────────────────────────────────────────────────────────────────────┐
│ Campaign | Channel | Status (chip) | Audience | Spend | Clicks | Orders | Revenue                  │
│ row actions in a trailing More menu: Schedule, Pause, Send test, Open in Listmonk/Postiz           │
└────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

### Flow `/c/[client]/flows/[id]` (Flow), data page
```
PageHeader  crumbs Client / Flows   title "Abandoned checkout"  [Live] chip   [Pause] [Save changes] [Open in n8n]
┌ Steps (2/3) ───────────────────────────────┐ ┌ Last 30 days · sample (1/3) ─────────┐
│ vertical list of step rows joined by a     │ │ 3 figures: 412 Entered · 58 Ordered   │
│ 1 px hairline: kind (caption chip) · title │ │ (14%) · ₹1.9L Revenue                 │
│ · sub (secondary) · count (right, tabular) │ ├ Step: WhatsApp reminder ─────────────┤
│ selected step on the inset fill            │ │ label/value rows; message in code    │
└────────────────────────────────────────────┘ ├ Results by step ─────────────────────┤
                                               │ 3 rows: step · orders · revenue       │
                                               └───────────────────────────────────────┘
```
Editable values (wait times, offer values) are inputs with the 3:1 edge in the step card; Save changes is the primary.

### Contacts and segments `/c/[client]/contacts` (Contacts), data page
```
PageHeader  Contacts and segments  meta "Synced from Shopify every hour"        [New segment]
KpiRow ×4   Contacts 18,420 · Email opted in 12,900 · WhatsApp opted in 6,100 · Repeat buyers 1,380
┌ Segments "Rules run in Twenty; audiences sync to Meta and Google" ────────────────────────────────┐
│ Segment | Contacts | Email | WhatsApp | Ad audience | Flows using it | AI note (secondary)          │
└────────────────────────────────────────────────────────────────────────────────────────────────────┘
┌ Contacts   [Search: Name, phone or email] ────────────────────────────────────────────────────────┐
│ Contact ("Customer 10482") | City | Orders | Spent | Last order | Opted in | Segments              │
└────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

### Connections and agents `/c/[client]/settings` (Connections), reading page, 1040 px
```
PageHeader  Connections and agents                                               [Add connection]
┌ Data connections ─────────────────────────────────────────────────────────────────────────────────┐
│ Source | Through | Access | Last sync | State (chip)        9 rows                               │
└───────────────────────────────────────────────────────────────────────────────────────────────────┘
┌ Agents  "Claude via Managed Agents · read-only data access · every Action needs approval" ────────┐
│ Check | Reads | Schedule | Last run | Actions, 30 days | Accepted | On (switch, labelled)          │
└───────────────────────────────────────────────────────────────────────────────────────────────────┘
```
Add connection opens a stepped dialog; the current step is marked in Flare.

### Admin `/admin`, reading page, 1040 px
Tabs Clients | Users; each a card with one table and a primary "Add client" / "Invite user" in the page header.

## 8. Responsive and checks

- 1440 and 1366: as sketched. 1280 to 1024: sidebar rail, 2/3 + 1/3 rows stack. 900 and below: 16 px page padding, KPI rows 2 columns, tables scroll inside their card. 390 and 320: one column, no sideways page scroll.
- Every screen ships an e2e test: demo client numbers, axe in both themes, screenshot to `docs/screens/<milestone>/`.

## 9. Reference screenshots

`/ui` at 1440 × 900, device scale 1. Regenerate with `UPDATE_DIRECTION_SHOTS=1 pnpm exec playwright test e2e/ui-kit.spec.ts`.

| Light | Dark |
| --- | --- |
| ![UI kit, light](direction/ui-light.png) | ![UI kit, dark](direction/ui-dark.png) |
| ![UI kit, light, full](direction/ui-light-full.png) | ![UI kit, dark, full](direction/ui-dark-full.png) |

## 10. Proposed, needs owner

- Floating sidebar panel (BoardUI) instead of a full-height chrome column.
- Secondary text ink uses `ink-secondary` (`#525252` / `#a6a6a6`), not `ink-muted`, because `ink-muted` falls below 4.5:1 on the inset fill and the AI tint.
- Dark layer greys `#1b1a19` (card) and `#242322` (inset, overlay), stepping from the owner's `#131211`.
- Primary fill in dark is Flare `#ff6a33` with ink text (white on Flare fails contrast); light uses `accent-ink` `#b53a0c` with white.
- Priority chips: High negative, Medium warning, Low neutral.
