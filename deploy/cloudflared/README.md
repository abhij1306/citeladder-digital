# Cloudflare Tunnel and Access

The apps host has no inbound ports. `cloudflared` (compose profile `tunnel`, enabled by
`deploy/install.sh` when `CLOUDFLARE_TUNNEL_TOKEN` is set) connects out to Cloudflare and sends
every public hostname to Caddy, which routes by subdomain (`deploy/caddy/Caddyfile`).

## Tunnel

1. Zero Trust dashboard → Networks → Tunnels → Create a tunnel (type Cloudflared). Copy the token
   into `CLOUDFLARE_TUNNEL_TOKEN` (install prompt or `install.env`).
2. Add one public hostname per site, each with service `http://caddy:80`:

| Hostname | Engine |
| --- | --- |
| `console.<domain>` | CiteLadder Console |
| `crm.<domain>` and `*.crm.<domain>` | Twenty (one workspace subdomain per client) |
| `mail.<domain>` | Listmonk |
| `wa.<domain>` | Chatwoot |
| `social.<domain>` | Postiz |
| `flows.<domain>` | n8n |
| `bi.<domain>` | Metabase |
| `mcp.<domain>` | actions-mcp (`/actions/mcp`) and warehouse-mcp (`/warehouse/mcp`) for Claude Managed Agents |
| `status.<domain>` | Uptime Kuma (admin: ENGINE_ADMIN_USER; monitors from `deploy/monitoring/provision.sh`) |

Only the sites of the engines you installed (`--engines`) need a hostname. `*.crm.<domain>` is
a second-level wildcard: it needs a proxied wildcard DNS record and an edge certificate that
covers it (Advanced Certificate Manager), because Universal SSL covers one level only.

## Access policies

Create one self-hosted Access application per hostname above (or one application listing all of
them) with an **Allow** policy for Cube27 staff: the Google Workspace identity provider limited to
the Cube27 domain, or email one-time PIN limited to `@cube27` addresses. Session duration 24h.

Copy the Console application's **AUD tag** into `CF_ACCESS_AUD` and the team domain
(`<team>.cloudflareaccess.com`) into `CF_ACCESS_TEAM_DOMAIN`; the Console validates the Access JWT
against them (`AUTH_MODE=access`).

Only these paths bypass Access (policy action **Bypass**, include **Everyone**), each as its own
Access application with the path set, so the specific path wins over the hostname application:

| Application | Path | Why |
| --- | --- | --- |
| `flows.<domain>` | `/webhook/*` | Shopify and WhatsApp delivery webhooks into n8n flows |
| `wa.<domain>` | `/webhooks/whatsapp/*` | Meta WhatsApp Cloud API webhooks into Chatwoot |
| `mcp.<domain>` | `/actions/mcp`, `/warehouse/mcp` | Claude Managed Agents call the MCP servers from Anthropic's network |

Every other path on every hostname stays behind the Allow policy. Webhook senders are verified before
anything acts on them: Caddy sends `flows.<domain>/webhook/*` to the worker's gate, which checks the
Shopify HMAC with the client's `SHOPIFY_CLIENT_SECRET_<SLUG>` and only then forwards to n8n; Chatwoot
checks Meta's verify token and signature.
The MCP servers refuse every request without a per-run bearer token: HMAC-signed with
`MCP_RUN_TOKEN_SECRET`, bound to one client and one running `agent_runs` row, and expiring after an
hour. With `AGENT_RUNTIME=managed` and a tunnel, `install.sh` points `ACTIONS_MCP_URL` and
`WAREHOUSE_MCP_URL` at `https://mcp.<domain>/…` so the agents get public URLs.
