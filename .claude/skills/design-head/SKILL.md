---
name: design-head
description: The owner's design rules for CiteLadder Digital's Console - what worked in Cube27's other apps, the defects that kept coming back, and how to self-check, review and rate UI. Use before shipping any visible UI change (builder self-check and reviewer pass), for UI polish passes, and for the milestone visual review.
---

# Design head

Two uses:

1. **Preventive check.** Every builder applies [Keep](#keep-what-worked) and [Avoid](#avoid-the-defects-that-kept-coming-back) to the screens it touched before opening a PR, then the [polish checklist](#polish-checklist).
2. **Review.** The reviewer and the milestone visual review score screens with the [rubric](#rubric) and list findings against the owner's rules.

The owner's view: most issues are consistency. Looks can change; **one value per role** never does.

## Authority

- Owner rulings in `docs/decisions.md` override this skill and any review. Agent readings are not decisions.
- During the unattended build, the approved look is: `docs/design/direction.md` (new design inspired by BoardUI; `docs/04-console-ui.md` and the tests' pinned demo numbers fix content and numbers), the tokens in `docs/design/tokens.json`, `docs/04-console-ui.md`, and this skill. Where they disagree, the newest dated owner ruling wins (this skill's rulings are dated after the design-system README).
- A visible change beyond those references is not invented by a builder: record it in `docs/decisions.md` as "proposed, needs owner" and list it in `docs/HANDOVER.md`.
- Never turn these rules into CI style bans.

## Keep: what worked

### Typography
- A handful of named roles, each one token set (face, size/line height, weight), rendered through one `Text` component in `packages/ui`. Screens pick a role, never a size, weight or colour class.
- Roles: page title 20/28 regular in the display face, Instrument Sans (not 24/600, not Cal Sans); heading 16/24 medium (card, dialog, drawer, empty-state titles); subheading 14/20 medium; body 14/20 regular (cells, metric labels in secondary ink); label 14/20 medium (buttons, current tab, nav, field labels); prose 16/26; caption 12/16 regular or medium (help, column heads, tags); figure 24/32 medium tabular (metric values; 32/40 for one hero figure); code 13/20 mono.
- Sizes 12, 13, 14, 16, 20, 24, 28, 32 only; weights 400/500 only, nothing heavier than 500 (owner ruling 2026-12-05); emphasis is 500; 12 px floor; nothing uppercase, no tracking.
- Exactly two text inks, primary and secondary; disabled is secondary at 60 %. No light grey text.
- Headings wrap with `text-wrap: balance`, paragraphs with `pretty`. Icon strokes 1.75 at 16 px, 2 at 12–14 px.
- One job per face: sans for UI and numbers (tabular), mono only for code, ids and keys, display only for page titles. Face names live in one config.

### Layout and spacing
- One scale: 2, 4, 8, 12, 16, 24, 32, 48, 64. Roles: 4 label to control, field to help, figure label to value; 8 icon to label; 12 control and cell padding; 16 card padding, between cards, card head to body, form rows; 24 page padding and form groups; 32 between titled groups.
- Page padding: inline 24 (16 below 900 px), block 16.
- The main area's first row (tabs, else filters) is centred on the sidebar's first row beside it. One shared offset token; no per-page nudges.
- Controls 24/32/44 only; tabs 32; table head 36, rows 40.
- Data pages fill the main column. Reading pages (Actions, Action detail, Connections and agents, admin) sit in a centred 1040 px column, title and header actions included. Fields 640, articles 720 live inside templates only. Collapsing the sidebar grows the main area in place.
- Chrome budget: masthead, tabs, one filter row; the first card within 240 px at desktop, in the top half at 1366×650.
- Settle the shell's geometry once, as tokens, before page work; pages only fill slots.

### Loading
- Each route's skeleton is shaped blocks in the inset fill, radius 4, ≥ 12 px high, on the real cards at final size (figures, tables with real columns and 40 px rows, charts), plus the tab and filter rows. Loaded content moves nothing by more than 8 px.
- A soft band sweeps across the blocks: linear gradient (transparent, card colour at 55 %, transparent), 50 % wide, −100 % to 200 % over 1.6 s ease-in-out, repeating. Still under reduced motion.
- Frame is `aria-busy`; only the verb ("Loading actions") is announced, after 300 ms.
- Live work (an agent running) is one small accent mark pulsing its opacity, not a skeleton.

### Empty, error and unknown states
- Every route on a new client has one designed state: what will appear, why it is empty, one primary action. One tight centred group below the chrome.
- A never-filled collection shows no filters, counts, "All (0)" tabs, export or empty widgets; an empty table is one state block without column heads (heads stay only when a filter emptied it).
- A failed read stays inline: what failed, one Retry, "Copy reference"; shell and tabs stay usable. Never raw server text.
- Kinds of nothing are distinct words from one `Absence` component: zero only for a real zero; not measured, not connected, not set, not applicable, unavailable. A zero change is "±0" with its unit.
- A disabled control keeps its frame and says why; offer the step that lifts it.
- Forms validate in the app: sentence under the field, `aria-invalid` + `aria-describedby`, focus the first invalid field. Never browser bubbles.

### Colour and contrast
- Values follow WCAG 2.2 AA: every ink and status colour passes AA on every surface it can sit on, in both themes. A contrast script reports the lowest ratios (part of the milestone gate).
- Roles, not hexes: ground, chrome, card, inset, overlay, scrim. Three neutral edges: hairline (cards, rows), soft control edge (buttons, search, filters, selects), 3:1 line (text inputs, checkboxes, radios, switches only).
- **Primary action buttons are accent-filled** in a shade deep enough for AA; every other button keeps the soft control edge. Buttons get subtle depth (faint gradient, soft low shadow); read-only status chips stay flat. Otherwise the accent means "this client, here": the client's series, current nav item, tab or step; never a link, status, focus ring or decoration, and never error-like.
- Status hues mean status only, one hue per meaning, with a glyph and a word.
- Hairlines are one ink at about 10–11 % alpha, not a solid grey per surface.
- Dark neutrals are near-neutral greys, never blue-tinted; darkest ground `#131211`. Each dark layer steps lighter (≥ 1.05:1 on adjacent pairs) and keeps its edge; floating surfaces get a faint 1 px inset top highlight and light shadows.

## Avoid: the defects that kept coming back

Test touched screens at every width, both themes, with long, short and missing data.

**Rhythm and alignment**
- Uneven padding: one gap per role; equal left and right padding; measure the render.
- Card head in a left column: heads on top, body below at full width.
- A one-figure card stretched to a tall neighbour: no card more than a third empty.
- Capped page left-aligned: capped pages are centred; others have no max width.
- Content jumping when a scrollbar appears: `scrollbar-gutter: stable` beside fixed chrome.
- Icons taller than their text: glyph box sized from the font size, centred on the line.
- Card head actions pushed to a second row: title, then search, then actions on one row; a subtitle sits as muted trailing text on the title row or is dropped.
- Icons or meta centred on a multi-line block: align with the first line.
- Controls closer to one edge of a row: equal top and bottom padding around the tallest control; logos and avatars come from one mark component sized from the icon role.

**Figures**
- Metric cards in 4–5 rows with bars or extra lines: two rows only (label with an info hint holding period, basis, comparison; then value with its change on the baseline). No bar, third row, button or sentence.
- 2 + 1 orphans: columns from the figure count; values at the cell foot.
- "vs previous" on every delta: the basis goes in the hint.

**Tables and lists**
- URLs wrapping onto several lines: one line with ellipsis in a `min-w-0` box, full value in a keyboard-reachable tooltip; URLs keep their tail. Test a 200-character URL.
- Identity column squeezed: it takes the spare width and is pinned.
- Labels or heads breaking mid-word: never; the value moves under the label first.
- Cut headers and dates: column floors; table min-width = sum of floors; frame scrolls with an edge fade.
- Walls of identical cards: like items are one table or list (Creatives cards are an owner choice).
- Row titles underlined at rest: plain ink, underline on hover/focus; the whole row is the hit area; no "View" button on a clickable row. Decoration inside such rows is `pointer-events-none`.
- 100 % beside 100.0 %: one formatter per type; time zone once per table.

**Filters, toolbars, mastheads**
- Filters folded into "All filters" with room to spare: each filter its own trigger; fold only when the measured width can't fit.
- Toolbars full of default values: a default filter shows only its label ("Status ▾"), a set one "Status: Open".
- Header actions changing per tab: identical masthead actions on every tab; title keeps min(360 px, 40 %); extra actions fold into More.
- The same action or fact repeated: say each thing once.

**Overlays and motion**
- Tooltips covering adjacent controls; menus narrower than or offset from their trigger; checkmark gutters only on the checked row: align to the trigger, at least its width, one gutter on every row.
- Focus glow after a click: ring only for keyboard; nothing new painted after click, move, Shift, Escape, PageDown.
- Tabs reacting to PageDown: arrows, Home, End only.
- Per-component timings: one opening token, closing 80 % of it; sidebar collapse animates the grid track; reduced motion removes it.
- Sticky bars covering content: reserve their height as scroll padding.

**Responsive**
- Sideways scroll at 390 from one long value: `min-w-0` down every chain; no `nowrap` without truncation. Assert zero overflow at 320 and 390 with long data.
- Sidebar's last group hidden in short windows: test 1366×650 and 1280×620; edge fade where cut.

**Components**
- Several anatomies for one job: one component per job (figure, table, pager, filter bar, tabs, status, notice, empty state, skeleton, absence, page header). Retired ones reach zero importers in the same PR.
- Builders inventing paddings: specs carry values; component reference is monday.com's Vibe design system.
- Inner radii: the card clips its corners; inner parts carry no radius.
- One name per concept across sidebar, title, tab and breadcrumb; a named action is defined once.

**Copy and decoration**
- Descriptions restating their heading, captions explaining visible controls, placeholders repeating labels: cut them.
- Notes about how the screen works ("updates in place"): state what the user sees or must do.
- Slogan headings: name the task ("Add a client").
- Em dashes in UI copy: use a full stop, colon or comma. The lone "—" absence mark stays.
- Decorative number tiles, badges or animations with no state behind them: a mark renders from real state or goes.

## Polish checklist

Run on every touched screen before the PR:

1. 1440×900, 1366×768, 982×800, 390×844, 320 wide; 1366×650 short; light and dark.
2. Empty client, seeded demo client, and long values (200-char URL, 60-char product name, ₹99,99,99,999).
3. Loading skeleton matches the loaded layout (no shift > 8 px).
4. Keyboard: tab order, visible ring, Escape closes, no ring after click.
5. axe: zero violations. Contrast script: lowest ratio ≥ 4.5:1 for text.
6. Type roles only; spacing from the scale; controls 24/32/44; rows 40.
7. Copy rules: sentence case, no em dashes, no restating, numbers with period and basis.
8. Screenshot saved under `test-results/screens/` and compared with `docs/design/direction.md` (content and numbers with `docs/04-console-ui.md` and the pinned demo numbers).

## Rubric

Eight categories, 1–10 each: spacing, hierarchy, components, surfaces, layout and navigation, data display, states, keyboard and pointer. 7 = a typical well-made SaaS app; 9 = Stripe Dashboard or Linear. A P0 caps its category at 5; more than five P1 cap it at 6.5. The milestone visual review passes at a mean ≥ 8.5 with no open P0.

Reviewer output per finding: screen, viewport/theme, rule broken (quote the line above), severity (P0 blocks use or breaks a rule here; P1 visible inconsistency; P2 polish), fix expected.

## Builder spec template (for UI tasks)

Goal (one line) · screens and routes · components used (from `packages/ui`) · values (type roles, spacing, sizes) · states (loading, empty, error, absence) · data per element · acceptance (measurable: positions at 1440×900, zero overflow at 320, axe clean, screenshots) · out of scope.

## Owner preferences

- Technical SaaS, layered, not editorial.
- References: Stripe dashboard (closest), superhuman.com; monday.com for dashboards; Vibe for any component reference. Gradients used for layering are fine. Avoid heavy animation.
- "Absolutely consistent and boring, no deviations."
- Sidebar need not be vertically dense.
- Scrollbars hidden with a subtle hover colour.
- A design system is tokens, components and a few compositions, not every page mocked.
