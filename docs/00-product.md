# 00 — Product

## One line

An internal Console where Cube27 marketers see every client's marketing in one place, and Claude agents find optimization opportunities across channels and propose changes a marketer approves.

## Why it exists

Google, Meta and Amazon already automate bidding, targeting, placement and creative variation inside their own platforms. Anyone can connect tools and run ads. The edge is analysis across channels against the client's real orders, margin, stock and AI-answer visibility, which no single platform sees. This product is that layer, plus one UI over the open-source tools Cube27 uses to execute.

## Users

| User | Does |
| --- | --- |
| Cube27 marketer | Reviews and approves Actions, runs campaigns and flows, checks results per client |
| Cube27 admin | Adds clients, connects data sources, manages agents and users |

No client logins. No public access: everything sits behind Cloudflare Access.

## Scope of this build (full product)

1. **Multi-client Console** (client switcher) with these native screens, with the content listed in `docs/04-console-ui.md` and the demo numbers pinned in `services/worker/src/reconcile.test.ts`, `mocks/fixtures/generate.test.ts` and the e2e specs, in the design of `docs/design/direction.md`:
   Home, Actions, Action detail, Revenue truth, Products, Creatives, Campaigns, Flows, Contacts and segments, Connections and agents.
2. **Warehouse**: one Postgres with per-client schemas, fed by ingestion (Shopify, Google Ads, Meta Ads; Airbyte in production, fixture loaders in dev/test) and by pulls from each engine.
3. **AI layer**: 9 checks as Claude agents (`docs/03-ai-layer.md`) that raise Actions through the Actions MCP server; approval, execution and measurement.
4. **Adapters** to the engines so daily work happens in the Console (`docs/05-adapters.md`): Listmonk, Chatwoot, Twenty, n8n, Postiz, Meta Ads (budget changes), plus read-only Google Ads, GA4 and CiteLadder.
5. **Deep links** for heavy editors (email design, flow canvas, chat inbox, post editor), with no second login.
6. **Mocks** for every external platform so the product runs end to end with no real accounts (`docs/06-mocks-and-fixtures.md`).
7. **Install**: `deploy/install.sh` brings everything up on one or two Ubuntu hosts behind Cloudflare Tunnel (`docs/07-infra-and-install.md`).

## Out of scope

- Client-facing logins, billing, invoicing.
- Launching or building ad campaigns from the Console (done in Ads Manager / Google Ads).
- Any change to an ad account or customer message without a human approval.
- Rebuilding editors the engines already have.
- Amazon Seller, Flipkart, Search Console ingestion (design for them; do not build).

## Success criteria for handover

- `deploy/install.sh` on a clean Ubuntu 24.04 VM brings the stack up; the Console opens behind Cloudflare Access.
- The seeded demo client (`demo_home_textiles`, mock data) shows every screen populated, consistent across screens.
- All 9 checks run on schedule against mock data and raise valid Actions; approve → execute (mock Meta) → measure works end to end.
- Every adapter's read and write paths pass contract tests against the real engine container or its recorded fixtures.
- CI green; `docs/HANDOVER.md` written.

## Glossary

| Term | Meaning |
| --- | --- |
| Client | A brand Cube27 runs marketing for |
| Engine | A self-hosted open-source tool doing the actual work (Listmonk, Chatwoot, …) |
| Check | One AI agent definition that looks for one kind of opportunity |
| Action | A proposed change with evidence, impact, proposal and measurement plan |
| Matched order | A Shopify order attributed to a campaign by coupon or UTM |
| Claimed orders | Orders an ad platform reports for a campaign |
