# 01 — Architecture

## Shape

```
                    Your marketers             Shopify / WhatsApp webhooks
                           │                              │
                 ┌─────────▼──────────────────────────────▼─────────┐
                 │  Cloudflare Tunnel + Access (login, no open ports)│
                 └─────────┬────────────────────────────────────────┘
   Apps host               │
   ┌───────────────────────▼──────────────────────────────────────────────┐
   │ Caddy ── console.  ── apps/console (Next.js)                         │
   │       ── crm.      ── Twenty          ── mail. ── Listmonk           │
   │       ── wa.       ── Chatwoot        ── social. ── Postiz           │
   │       ── flows.    ── n8n (customer flows only)                      │
   │       ── bi.       ── Metabase (internal ad-hoc only)                │
   │ services/worker (BullMQ): ingestion pulls, refresh, matching,        │
   │                           agent runs, execution, measurement         │
   │ services/actions-mcp: MCP server, only write path for agents         │
   │ services/warehouse-mcp: read-only SQL per client for agents          │
   │ services/platform-mcp: gateway, per-client platform reads for agents │
   │ Postgres 16 (warehouse + each engine's DB) · Redis                   │
   └──────────────────────────────────────────────────────────────────────┘
   Data host: Airbyte (production ingestion of Shopify, Google Ads, Meta)
   External: Hosted agent runtime · Google Ads API / Meta Graph / GA4 Data API / CiteLadder API
```

## Repository layout

```
apps/
  console/                Next.js App Router, shadcn/ui (Radix), Tailwind
services/
  worker/                 BullMQ queues + schedules; job handlers
  actions-mcp/            MCP server (TypeScript SDK): actions.create, actions.list_open
  warehouse-mcp/          MCP server: sql.query (read-only, per-client role)
  platform-mcp/           MCP gateway: google_ads.*, meta_ads.*, ga4.*, citeladder.* for the run's client
packages/
  db/                     Drizzle schema, migrations, SQL views, seeds
  core/                   Domain types, money/time utils, Action JSON Schema (zod)
  adapters/               One folder per engine/platform; common Adapter interface
  agents/                 Checks, skills and writers: instructions.md, tools.json, defaults, scenarios; eval harness
  ingest/                 Raw tables: fixture loader, Airbyte sync client, batched raw reads
  mcp-host/               Shared HTTP host, run tokens and result shape for the MCP servers
  agent-runtime/          AgentRuntime interface: managed (hosted model), fake (CI)
  ui/                     Shared shadcn components themed with CiteLadder tokens
mocks/
  server/                 Test-only Hono app (Meta, Google Ads, GA4, CiteLadder, platform MCP tools, media generator)
  fixtures/               Demo client data generator
deploy/
  compose.apps.yaml       Production apps host
  airbyte/                Airbyte install (abctl) and connection templates
  compose.dev.yaml        Dev/test stack with profiles
  install.sh, upgrade.sh, uninstall.sh, apps.sh
  caddy/, cloudflared/, backup/, monitoring/, engines/, n8n/
docs/
```

## Services and responsibilities

| Service | Owns | Talks to |
| --- | --- | --- |
| console | UI, API routes (`/api/*`), auth from Cloudflare Access header, approvals | Postgres (read), worker (enqueue agent runs, ad jobs and engine writes; holds no engine tokens) |
| worker | All scheduled and queued jobs (ingestion, pulls, agent and skill runs, execution, measurement, ad copy and launches, engine writes) | Postgres, adapters, AgentRuntime, platform APIs |
| actions-mcp | Validating and storing Actions; rejecting bad ones with reasons | Postgres `core` |
| warehouse-mcp | Read-only SQL for agents, one client schema per session | Postgres via role `agent_ro_<client>` |
| platform-mcp | Read-only platform tools for agents at `/<google-ads\|meta-ads\|ga4\|citeladder>/mcp`; the client comes from the run token, its accounts and tokens from `client-settings.env` and `core.secrets` | Google Ads API, Meta Graph API, GA4 Data API, CiteLadder API (the mock server in dev) |
| Engines | Sending, flows, contacts, social publishing | Their own DBs; called via adapters |

## Key flows

1. **Ingest** (worker, schedules in `docs/02-data-model.md`): Shopify/Ads → `raw_<client>` (Airbyte in prod, fixture loader in dev) → `refresh` job rebuilds `c_<client>` views → `match_orders` job writes `order_attribution`.
2. **Engine pulls** (worker, hourly): adapters read campaign/flow/post/contact stats from engines → `c_<client>` tables.
3. **Checks** (worker): after refresh, enqueue `agent_run(client, check)` → AgentRuntime runs the check with its tools → Actions via actions-mcp → Console shows **To review**.
4. **Approve** (console): marketer approves/edits/declines → `action_events` → worker `execute_action` (adapter or manual task).
5. **Measure** (worker): after `window_days`, `measure_action` runs the stored metric query → Verified / No effect.

## Environments

| Env | Where | External platforms | Engines |
| --- | --- | --- | --- |
| dev / test | Developer machine, CI | `mocks/server` (tests, eval, e2e, demo seed only) | Real containers via compose profiles, or recorded fixtures when memory is short |
| production | Apps host + data host | Real APIs (configured after handover) | Real containers |

Switching is configuration only: every external base URL comes from env (`META_GRAPH_BASE_URL`, `PLATFORM_MCP_URL`, `CITELADDER_API_BASE`, …). Production never falls back to the mock server: an unset platform setting turns that source off or answers "not connected".
