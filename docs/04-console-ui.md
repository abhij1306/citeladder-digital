# 04 — Console UI

## Design system

- **shadcn/ui on Radix UI** (`npx shadcn@latest init --base radix`), Tailwind, components in `packages/ui`.
- Theme = CiteLadder tokens from `docs/design/tokens.json`, adjusted by the owner rulings in the `design-head` skill (decision 2026-12-04; they win where the two differ). Map them to shadcn CSS variables in `packages/ui/styles/theme.css`, light and dark:

| shadcn variable | CiteLadder token |
| --- | --- |
| `--background` | `paper` (#f4f4f4 / dark ground `#131211`) |
| `--card`, `--popover` | `surface` (#ffffff / #151515) |
| `--muted` | `surface-sunken` |
| `--foreground` | `ink` (primary text ink) |
| `--primary` | accent in its AA-deep shade (primary action buttons only) |
| `--primary-foreground` | text on the primary fill (AA) |
| `--muted-foreground` | `ink-muted` (second and last text ink) |
| `--border` | hairline: ink at about 10 to 11 % alpha |
| `--input` | soft control edge (buttons, search, filters); 3:1 line for text inputs, checkboxes, radios, switches |
| `--ring` | `focus` (ink, keyboard only) |
| `--accent` | `accent` Flare (#e8501a / #ff6a33): primary buttons (deep shade) and "this client, here" marks |
| `--destructive` | `negative` |
| chart-1..4 | `data-1` (Flare, the client), `data-2` (ink), `data-3`, `data-other` |

- Visual rules (enforce in review; full list in the `design-head` skill):
  - Buttons: primary action buttons accent-filled in the AA-deep shade with subtle depth (faint gradient, soft low shadow); all other buttons surface with the soft control edge, or ghost. Status chips flat.
  - Accent otherwise marks "this client, here" only: client series, current nav item, tab or step, AI tint `accent-soft`. Never a link, status or focus ring.
  - Type roles via one `Text` component: page title 20/28 regular display face; heading 16/24 medium; subheading 14/20 medium; body 14/20; label 14/20 medium; caption 12/16; figure 24/32 medium tabular; code 13/20 mono. Weights 400/500 only (500 cap). Two text inks.
  - Spacing 2/4/8/12/16/24/32/48/64; page padding 24 inline, 16 block; controls 24/32/44; tabs 32; table head 36, rows 40; radius ≤ 8 px, inner parts unrounded.
  - Metric cards: two rows (label with info hint, value with change); columns from the figure count. Counts in brackets on tabs ("To review (12)"). Status colours always paired with a glyph and a word.
  - Dark theme: near-neutral greys from `#131211`, each layer slightly lighter with its edge.
  - Component reference: monday.com's Vibe design system.
- Fonts: Geist (UI and figures, tabular), Geist Mono (code, ids), Instrument Sans (page titles only), self-hosted via `next/font`; face names in one config.
- Charts: shadcn charts (Recharts). BoardUI (boardui.com and its free MIT repo) is the main visual inspiration for chart cards, dashboard density and overall look; do not copy its Pro components.
- Light and dark themes; theme switch in the user menu.

## Shell

- Left sidebar (232 px, an owner ruling that overrides the 248 px `sidebar-width` token, collapses to icon rail under 1280 px): client switcher (top), Home, Actions (count), Alerts, **Plan**: Goals and plan, Reports, Skills; **Insights**: Revenue truth, Products, Landing pages, Marketplaces, Leads, Creatives, Competitor ads, AI visibility (deep link to CiteLadder); **Run**: Campaigns, Flows, Contacts and segments, Creators; **Settings**: Connections and agents; then All clients and, for admins, Admin. Lead generation clients see Leads instead of Products, Marketplaces, Contacts and segments, Flows and Creators; ecommerce clients do not see Leads.
- Top bar 56 px: breadcrumbs, page title (20/28 regular display face), page actions identical on every tab of a page.
- Dates: All clients, Home, Revenue truth, Products, Landing pages, Marketplaces, Leads, Campaigns and Flows take `?period=` (`yesterday`, `7d`, `30d`, `this_month` or `YYYY-MM`; default the last full month) from one `PeriodFilter` menu in the page header. Presets end yesterday in the client's timezone and compare with the same number of days before (`this_month` with the same days last month, up to its last day). The sidebar and client switcher carry the choice between these screens. When ad data ends before the period does, the header says how far it reaches, by the platform with live campaigns that is furthest behind.
- Client switcher scopes every page and API call (`/c/[client]/...`). Last client remembered per user.

## Screens

This table fixes each screen's content (facts, columns, labels); demo numbers are those pinned in `services/worker/src/reconcile.test.ts`, `mocks/fixtures/generate.test.ts` and the e2e specs. Every screen follows `docs/design/direction.md`.

| Route | Content | Data |
| --- | --- | --- |
| `/clients` | Every active client in one table, those that need attention first: status (connection down, no orders yet, high-priority Actions, nothing urgent), attributed revenue or leads with change, spend, return or cost per lead, open Actions, last day of ad data | `v_home_kpis`, `v_lead_kpis`, `ad_daily`, connections, actions |
| `/c/[client]` | KPI row (attributed revenue, spend, return, new contacts); "AI found this week" card (top 3 Actions); By channel table; Running now; Segments | `v_home_kpis`, `v_channel_summary`, actions, segments |
| `/c/[client]/actions` | Tabs: To review, Approved and measuring, Verified, Declined; KPI row; ranked table | actions |
| `/c/[client]/actions/[id]` | AI finding, evidence table + sources, reasoning list, proposed change, measurement, decision (note, Approve / Edit amounts / Decline), timeline of events | actions, action_events |
| `/c/[client]/alerts` | Recent alerts (title, detail, rule, when, link to the screen that shows it); Who gets messages (person, alerts and daily summary switches, last message with its state and reason, Send test, Remove); What raises an alert (rule, what it compares, limit, on/off). Everyone reads, admins change | alerts, alert_recipients, team_messages, alert_rules |
| `/c/[client]/goals` | Month menu (six months back to three ahead) and Set goals; a card per goal (result, target, expected by now, where the month is heading, verdict); the growth plan (Actions with their status and measured result, and other work with a result the marketer writes; goal it helps, due date, overdue mark); earlier months against their goals. Opens on the current month, or the newest month with data | goals, plan_items, actions, `v_home_kpis` |
| `/c/[client]/reports` | Monthly reports (month, day the numbers were read, last changed by); Create report for this month or the six before it; a notice while the agency has no name | client_reports, agency_profile |
| `/c/[client]/reports/[month]` | Summary to edit, finished work and next steps to include or leave out, the report's numbers with change and goal, what is missing; Open PDF, Download PDF, Refresh numbers, Delete. The PDF carries the agency's name, logo and contact line | client_reports, `v_home_kpis`, `v_channel_summary`, `v_lead_channels`, actions, plan_items |
| `/c/[client]/revenue` | AI summary; KPIs; claimed vs matched bars per channel; by-channel table (over-claim badge); orders with no campaign | `v_revenue_truth` |
| `/c/[client]/products` | AI summary; KPIs; products by margin after ads with "AI says" badge; cost sheet upload | `v_product_margin` |
| `/c/[client]/creatives` | AI summary; briefs from competitor gaps (when open); creative cards with 14-day CTR bars, status Fresh/Tiring/Tired, spend, AI note; "What works for this client": score, likely range, result, ads with vs without, orders or leads, and cost for each format, angle and offer; "Draft a creative brief" | `v_creative_health`, `creative_ads`, `ad_daily`, actions |
| `/c/[client]/creatives/drafts/[id]` | Ad draft: brief, copy variants (write or rewrite), visuals (upload; Generate only when a generator is connected, with the cap), ads (visual, copy, URL with UTM, ad set, placement), import of an ad sheet (CSV, one row per ad, across campaigns and ad sets; all rows or none), Remove before the first send, creative score with its range and basis, critique, Send for approval, RSA CSV export | ad_drafts, ad_draft_items, ad_assets, media_generator |
| `/c/[client]/competitor-ads` | This week's brief (long runners, angles run long by several competitors, new angle or offer, tested hard, open briefs); filters by competitor, status, angle, format; Re-check due (count); ad grid (asset, competitor, days running, angles, status); ad detail drawer (asset, copy, dates, tags, re-check, check history); Competitors (add, edit, links to each brand's live Meta ads, and Google ads when its website is set); Add ad | competitor_ads, competitor_ad_checks, actions |
| `/c/[client]/campaigns` | Tabs by channel with counts; week calendar; campaigns table; actions: schedule, pause, send test (adapters); "Open in Listmonk/Postiz" deep links | campaigns, messaging_daily, social_posts |
| `/c/[client]/flows/[id]` | Steps with counts; results by step; step settings (wait times, offer values editable); on/off; "Open in n8n" | flow_steps_daily + n8n adapter |
| `/c/[client]/contacts` | KPIs; segments table with AI notes; contacts table (hashed IDs shown as "Customer 10482"; plain details fetched on demand from Twenty for admins only) | contacts, segments |
| `/c/[client]/conversion` | KPIs (visits, conversion rate, mobile and desktop rate); steps from visit to order, or to enquiry for a lead generation client, with the biggest loss marked and mobile next to desktop; landing pages with their rate against the other pages; a gap is named only when it is larger than chance | `landing_page_events_daily`, orders |
| `/c/[client]/conversion/audits`, `/audits/[audit]` | Check a page (address, and adding the client's site the first time), checked pages with their result, the client's sites; one check with its problems by message, trust, speed, phone layout and forms, each with what was seen and what to change, what could not be checked, and Send for approval per problem | page_audits, page_findings, client_sites |
| `/c/[client]/conversion/tests`, `/tests/[test]` | Test log (planned, running and finished tests with the measured result) and New test; one test with its hypothesis, both sides with visits, conversions, rate and likely range, visits needed for the lift hoped for, what weakens the result, and the decision. A result counts as better or worse only when chance is an unlikely explanation | page_tests, `landing_page_events_daily` |
| `/c/[client]/creators` | KPIs (creator cost, orders and sales with a code, return from codes); Needs attention (late work, approvals, ad rights ending); campaigns table; creators table with sealed contact details (admins open them, each view is recorded); Add creator, New campaign. Code sales are always labelled as the countable part, not the whole effect | creators, creator_campaigns, creator_bookings, `creatorSales` |
| `/c/[client]/creators/[campaign]` | KPIs; brief; video script (AI writes an idea, 3 to 5 openings, scenes and what to avoid; shows what it was written from; Copy script); booked creators (code, fee, products sent, payment, code sales) with notes when the same orders are counted elsewhere; deliverables (due, status, ad rights) with a drawer to upload or link content, approve after the ad label check, request changes, mark as posted and record usage rights with proof and expiry | creator_deliverables Approved content with a file and current ad rights has Use in an ad, which copies it into an open ad draft; the draft names the creator and the rights |
| `/c/[client]/skills` | Skill cards (title, description, last run, Run with an inputs dialog), daily cap reason when Run is disabled, run history (Skill, Inputs, Run by, Started, Status, Cost) | skills, skill_runs |
| `/c/[client]/skills/runs/[run]` | Reading page: status, inputs, answer, cost, run time, findings, evidence, Actions raised, caveats; queued/running live line, failed and budget-stopped notice with Retry; Export (copy Markdown, download Markdown, save as PDF through print) | skill_runs, actions |
| `/c/[client]/settings` | Data connections with state; agents table (schedule, last run, Actions 30 d, accepted, on/off); add connection wizard | connections, checks, agent_runs |
| `/admin` | Clients (create, archive), users and roles, agency details for reports, audit log | core |

"AI summary" banners: one sentence generated by the check that owns the screen at its last run (stored on `agent_runs.summary`), with a link to its Actions. Use `accent-soft` background and an `AI summary` mono label.

Empty, loading and error states for every screen, per the `design-head` skill: skeletons at final size with the shimmer band; unknown values through `Absence`; empty states say what is true and what to do next ("No orders yet. Shopify syncs every hour; the first data lands at 10:05.").

## API (Next.js route handlers, zod-validated)

| Method + path | Does | Role |
| --- | --- | --- |
| GET `/api/c/:client/home?period=` | Home payload | marketer |
| GET `/api/c/:client/actions?status=` | List + counts | marketer |
| GET `/api/actions/:id` | Action + events | marketer |
| PATCH `/api/c/:client/lead-forms` | Turn reading of Meta and Google lead forms on or off `{enabled}` | admin |
| POST `/api/c/:client/goals` | Set or clear a month's goals `{month, targets}` | marketer |
| POST `/api/c/:client/plan`; PATCH `/api/c/:client/plan/:item` | Add an Action or other work to the growth plan; edit or remove it | marketer |
| POST `/api/c/:client/page-audits`; POST, DELETE `/api/c/:client/sites` | Check a page on one of the client's sites; add or remove a site | marketer |
| POST `/api/c/:client/page-findings/:id/action` | Send a page problem for approval as a `copy_change` Action; an open one for the same page and problem is returned | marketer |
| POST `/api/c/:client/page-tests`; PATCH `/api/c/:client/page-tests/:id` | Log a landing page test; enter results from another tool, record the decision, or cancel | marketer |
| POST `/api/c/:client/reports`; PATCH `/api/c/:client/reports/:month` | Create a month's report; save, refresh or delete it | marketer |
| GET `/api/c/:client/reports/:month/pdf` | The report as a PDF file (`?open` shows it in the browser) | marketer |
| POST `/api/admin/agency` | Agency name, contact line and logo | admin |
| POST `/api/actions/:id/approve` | `{note?, edits?}` → enqueue execution | marketer |
| POST `/api/actions/:id/decline` | `{reason, note?}` | marketer |
| POST `/api/actions/:id/done` | Mark manual/none executor done | marketer |
| GET `/api/c/:client/revenue|products|creatives|campaigns|contacts` | Screen payloads | marketer |
| POST `/api/c/:client/competitor-ads` | Add ad (multipart: capture fields + optional asset) → queue `tag_competitor_ad` | marketer |
| POST `/api/c/:client/competitor-ads/:id/checks` | Re-check `{status: running|stopped}` | marketer |
| POST `/api/c/:client/ad-drafts`; `/api/c/:client/ad-drafts/:id/(copy|assets|assets/:asset/cover|generate|items|items/:item|sheet|submit)`; GET `…/:id/(rsa|sheet)` | New draft, write copy, upload or generate visuals, assemble or remove ads, download and import the ad sheet `{csv, replace}`, send for approval (`launch_ads`), RSA CSV | marketer |
| POST `/api/c/:client/competitors`; PATCH `…/competitors/:id` | Add or edit a competitor `{name, facebookPage, instagram, website}`; `facebookPage` takes a page ID or an Ad Library page link | marketer |
| POST `/api/c/:client/campaigns/:ref/(schedule|pause|test)` | Adapter writes | marketer |
| PATCH `/api/c/:client/flows/:ref` | On/off, step params | marketer |
| POST `/api/c/:client/segments` | Create segment in Twenty; optional ad audience sync | marketer |
| POST `/api/c/:client/runs` | Run checks now `{checks?}` | marketer |
| POST `/api/c/:client/alert-recipients` | `{channel, address, alerts, dailySummary, agreed?}` adds a person; WhatsApp needs `agreed: true` | admin |
| PATCH, DELETE `/api/c/:client/alert-recipients/:id` | Change what a person gets, or remove them | admin |
| POST `/api/c/:client/alert-recipients/:id/test` | Queue one test message, at most one a minute | admin |
| PATCH `/api/c/:client/alert-rules/:rule` | `{enabled, threshold}` | admin |
| GET `/api/c/:client/skills`, POST `/api/c/:client/skills/:key/runs`, GET `/api/c/:client/skill-runs`, GET `/api/skill-runs/:id`, GET `/api/skill-runs/:id/markdown` | Skills, run a skill, run history, a report, the report as a Markdown file | marketer |
| POST `/api/c/:client/costs` | Product cost CSV | marketer |
| CRUD `/api/admin/clients`, `/api/admin/users`, `/api/c/:client/connections`, `/api/c/:client/checks` | Admin | admin |

## Auth

Production: Cloudflare Access in front; verify the `Cf-Access-Jwt-Assertion` JWT against the team's certs (`CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_AUD`); map email → `core.users`. Unknown email → 403 page. Dev/test: `AUTH_MODE=dev` with a user picker. Every write logs to `audit_log`.

## Content rules

Sentence case everywhere; no em dashes in copy (use a full stop, colon or comma; the lone "—" absence mark is the exception); numbers over adjectives ("Named in 4 of 40 answers"); give the period; ₹ with Indian grouping (₹1,23,456; L for lakh in KPIs); no emoji, no exclamation marks, no "unlock/supercharge/seamless/AI-powered".

## Accessibility

Real buttons, links and labelled inputs; keyboard reachable; visible focus ring; 4.5:1 text contrast in both themes. Playwright runs axe on every screen in e2e.

## Leads (lead generation clients)

- Leads: figures for leads, cost per lead, cost per qualified lead and cost per customer; then the leads by stage, the leads with no channel by origin, and one table by channel and one by campaign with spend, claimed leads, leads, qualified, customers, revenue and the three costs. Costs cover only channels whose spend is known. No change against the previous period is shown, because recent leads are still moving.
- Import leads: one CSV file. A stage word it does not know becomes a question on the same form, and the answer is kept. A bad row rejects the whole file with the reason per row. So does any lead ID that looks like a phone number, even in a file of plain serial numbers: a 10-digit CRM record ID starting with 6 to 9 cannot be told apart from a mobile number, and phone numbers are never stored. Past imports list who, when and what changed. When the client's CRM already sends its leads, the form says so, because importing the same leads counts them twice. The same screen has the switch for Meta and Google lead forms (admins only, off by default) with the last read or the reason it failed.
- Home for a lead client: leads (with the change against the dates before), spend, cost per lead and customers; what the checks found; live campaigns with their leads; the by-channel table of the Leads screen. Revenue truth sets the leads Meta and Google claim against the client's own records, with revenue from customers. Campaigns shows leads, customers and revenue in place of orders and revenue.
- A lead client has no Products, Marketplaces, Contacts and segments, Flows or Creators: they are built from Shopify orders, store events and coupon codes. Skills lists only the skills whose check runs for the client. Add client asks how the client sells: online store or leads.
