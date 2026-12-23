# 00 — Product

## One line

An internal Console where agency marketers see every client's marketing in one place, and AI agents find optimization opportunities across channels and propose changes a marketer approves.

## Why it exists

Google, Meta and Amazon already automate bidding, targeting, placement and creative variation inside their own platforms. Anyone can connect tools and run ads. The edge is analysis across channels against the client's real orders, margin, stock and AI-answer visibility, which no single platform sees. This product is that layer, plus one UI over the self-hosted tools an agency uses to execute.

## Users

| User | Does |
| --- | --- |
| Marketer | Reviews and approves Actions, runs campaigns and flows, checks results per client |
| Admin | Adds clients, connects data sources, manages agents and users |

No client logins. No public access: everything sits behind Cloudflare Access.

## Scope of this build (full product)

1. **Multi-client Console** (client switcher) with these native screens, with the content listed in `docs/04-console-ui.md` and the demo numbers pinned in `services/worker/src/reconcile.test.ts`, `mocks/fixtures/generate.test.ts` and the e2e specs, in the design of `docs/design/direction.md`:
   Home, Actions, Action detail, Revenue truth, Products, Creatives (with ad drafts), Skills and skill reports, Competitor ads, Campaigns, Flows, Contacts and segments, Connections and agents, Admin.
2. **Warehouse**: one Postgres with per-client schemas, fed by ingestion (Shopify, Google Ads, Meta Ads; Airbyte in production, fixture loaders in dev/test) and by pulls from each engine.
3. **AI layer** (`docs/03-ai-layer.md`): 10 scheduled checks (the 9 core checks plus `competitor_ads`) and 6 on-demand skills as AI agents that raise Actions through the Actions MCP server; approval, execution and measurement.
4. **Competitor ads**: a per-client library of competitors' ads (manual capture first, Meta Ad Library for EU-reaching ads, a licensed provider later), long runners flagged, a weekly brief.
5. **Ad creation**: ad drafts with AI-written copy, uploaded visuals (a generator slot is built but off), a creative score from the client's own results, approval and launch on Meta, measured on matched orders.
6. **Adapters** to the engines so daily work happens in the Console (`docs/05-adapters.md`): Listmonk, Chatwoot, Twenty, n8n, Postiz, Meta Ads (budget, pause, retire, ad launch), plus read-only Google Ads, GA4 and CiteLadder.
7. **Deep links** for heavy editors (email design, flow canvas, chat inbox, post editor), with no second login.
8. **Test mocks** for external platforms so tests, eval, e2e and the demo client run with no real accounts (`docs/06-mocks-and-fixtures.md`); production never uses them.
9. **Install**: `deploy/install.sh` brings everything up on one or two Ubuntu hosts behind Cloudflare Tunnel (`docs/07-infra-and-install.md`).

## Out of scope

- Client-facing logins, billing, invoicing.
- Building campaigns from the Console; new ads launch into existing Meta ad sets only, Google ads stay manual (CSV export).
- Any change to an ad account or customer message without a human approval.
- Rebuilding editors the engines already have.
- Search Console ingestion. Marketplaces (Amazon, Flipkart, quick commerce) are planned as milestone M7 in `docs/10-plan.md`.

## Success criteria for handover

- `deploy/install.sh` on a clean Ubuntu 24.04 VM brings the stack up; the Console opens behind Cloudflare Access.
- The seeded demo client (`demo_home_textiles`, mock data) shows every screen populated, consistent across screens.
- A second seeded demo client (`demo_kitchen_studio`, invented lead generation business) shows the Leads, Home, Revenue truth and Campaigns screens and the lead truth check with data.
- All checks run on schedule against the demo data and raise valid Actions; approve → execute (mock Meta) → measure works end to end.
- Every adapter's read and write paths pass contract tests against the real engine container or its recorded fixtures.
- CI green; `docs/HANDOVER.md` written.

## Glossary

| Term | Meaning |
| --- | --- |
| Client | A brand your team runs marketing for |
| Engine | A self-hosted tool doing the actual work (Listmonk, Chatwoot, …) |
| Check | One AI agent definition that looks for one kind of opportunity |
| Action | A proposed change with evidence, impact, proposal and measurement plan |
| Matched order | A Shopify order attributed to a campaign by coupon or UTM |
| Claimed orders | Orders an ad platform reports for a campaign |
