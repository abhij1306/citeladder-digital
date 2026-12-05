# 07 — Infrastructure and install

## Hosts

| Host | Size (estimate) | Runs |
| --- | --- | --- |
| Apps | 8 vCPU, 32 GB RAM, 200 GB SSD, Ubuntu 24.04 | console, worker, actions-mcp, warehouse-mcp, platform-mcp, postgres, redis, twenty, listmonk, chatwoot, postiz, n8n, metabase, caddy, cloudflared, uptime-kuma |
| Data | 4 vCPU, 8 GB RAM, 100 GB SSD | Airbyte via `abctl` (Airbyte recommends 4+ CPUs and 8 GB) |

Both can be one host of 12 vCPU / 48 GB if preferred: `install.sh --single-host`.

## Compose files

- `deploy/compose.apps.yaml`: production apps host. Images pinned in `deploy/versions.env`. One Postgres with a database per engine plus `warehouse`; one Redis with separate DB indexes. Healthchecks on everything; `restart: unless-stopped`.
- `deploy/compose.dev.yaml`: dev/test with profiles (see `docs/06-mocks-and-fixtures.md`); mock server instead of real platforms.
- `deploy/airbyte/`: `install-airbyte.sh` (abctl, low-resource flag optional), connection templates (Shopify, Google Ads, Facebook Marketing) as JSON for the Airbyte API, and `airbyte-sync.ts` used by the worker to trigger syncs and read status.

## `deploy/install.sh` (one command)

Idempotent; safe to re-run. Steps:

1. Check OS (Ubuntu 22.04/24.04), CPU/RAM/disk; install Docker Engine + compose plugin if missing.
2. Interactive prompts (or flags / `install.env`): base domain, Cloudflare Tunnel token, Cloudflare Access team domain + AUD, admin email, Anthropic API key, SMTP for Listmonk, backup bucket (S3-compatible) credentials. Generate strong secrets for every database and app.
3. Write `/opt/citeladder-digital/.env` (mode 600).
4. `docker compose -f compose.apps.yaml up -d`; wait for health.
5. Run migrations, create admin user, apply engine bootstrap (Listmonk settings, n8n credentials + templates, Metabase connection to warehouse read role).
6. Configure Caddy routes per subdomain; start cloudflared with the token.
7. Optional `--with-airbyte`: run Airbyte install on this host (or print the command for the data host).
8. Install systemd timer for backups; print the URLs and next steps (connect Shopify, ads, WhatsApp in Connections).

Also ship `deploy/upgrade.sh` (backup → pull pinned images → migrate → health check → rollback on failure) and `deploy/uninstall.sh`.

## Network

- No inbound ports. `cloudflared` publishes subdomains: `console.`, `crm.`, `mail.`, `wa.`, `social.`, `flows.`, `bi.`, `status.`.
- Cloudflare Access policy on all of them (Google Workspace / email OTP). Bypass only: `flows.<domain>/webhook/*` (Shopify, WhatsApp delivery into n8n) and `wa.<domain>/webhooks/whatsapp/*` (Meta into Chatwoot). Document the exact policies in `deploy/cloudflared/README.md`.

## Operations

- Backups: nightly `pg_dumpall` + engine volumes → S3-compatible bucket, 30 days; weekly restore test script `deploy/backup/restore-test.sh`.
- Monitoring: Uptime Kuma on every subdomain + worker heartbeat endpoint; alerts to a Slack webhook from install.
- Logs: JSON to stdout; `docker compose logs`; worker job history in the worker logs (`deploy/apps.sh logs worker`). Bull Board was not built (`docs/known-limits.md`).
- Secrets: platform tokens stored encrypted in Postgres (`pgcrypto`, key from `.env`), never in logs.

## CI (GitHub Actions, `.github/workflows/ci.yml`)

On every pull request and push to `main`: install, lint, typecheck, `check:policy`, unit + integration tests (services: postgres, redis, mock server), eval harness with FakeRuntime, Playwright e2e against `pnpm dev` with seeded demo, `docker compose -f deploy/compose.apps.yaml config` validation, shellcheck on `deploy/*.sh`. Nightly: build all images; run `install.sh` in a fresh Ubuntu container in non-interactive mode and smoke-test.
