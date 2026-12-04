# Airbyte (production ingestion)

Airbyte runs only in production, on the data host (4 vCPU / 8 GB) or on the apps host with
`install.sh --single-host`. Dev and CI use the fixture loader (`INGEST_MODE=fixture`).

## 1. Install Airbyte

```sh
sudo deploy/airbyte/install-airbyte.sh --non-interactive            # data host
sudo deploy/airbyte/install-airbyte.sh --dry-run                    # show the steps only
```

abctl is downloaded at the version pinned in `deploy/versions.env` and checked against the
pinned sha256; the abctl version pins the Airbyte release it installs. Fewer than 4 vCPU
switches on `--low-resource-mode`. On the apps host the script also writes `AIRBYTE_API_BASE`,
`AIRBYTE_CLIENT_ID`, `AIRBYTE_CLIENT_SECRET` and `AIRBYTE_WORKSPACE_ID` to
`/opt/citeladder-digital/.env` and creates the warehouse login `airbyte_loader`. On a separate
data host, copy the output of `abctl local credentials` into those keys on the apps host, then
run `sudo deploy/airbyte/install-airbyte.sh --warehouse-only` there.

## 2. Let Airbyte reach the warehouse

Postgres is not published by default. Set `AIRBYTE_LINK_ADDRESS` (a private-network address of
the apps host that the data host can reach, never a public one) and optionally
`AIRBYTE_LINK_PORT` (default 55432) in `.env`, then `deploy/apps.sh up`: `apps.sh` adds
`deploy/airbyte/postgres-link.yaml`, which publishes Postgres on that address only.

## 3. Connect a client

This runs from a checkout of this repository on any machine that reaches the Airbyte API (the
apps host or an operator laptop) with Node 22 and pnpm 10: `corepack enable && pnpm install
--frozen-lockfile` once. Copy `templates/values.example.json` outside the repository, fill in
the platform credentials and warehouse address, then for each source of the client (a re-run
updates the existing source, destination and connection, e.g. after rotating a token):

```sh
set -a; . /opt/citeladder-digital/.env; set +a
pnpm --filter @citeladder/ingest airbyte:connect --client <slug> --source shopify --values /abs/path/values.json
pnpm --filter @citeladder/ingest airbyte:connect --client <slug> --source facebook_marketing --values /abs/path/values.json
pnpm --filter @citeladder/ingest airbyte:connect --client <slug> --source google_ads --values /abs/path/values.json
sudo deploy/airbyte/install-airbyte.sh --warehouse-only
```

Each run creates (or finds, by name) the source, the client's destination and a manual-schedule
connection, and prints `AIRBYTE_CONNECTIONS` merged with the value in the environment: replace
the line in `.env` with it (and re-source `.env`) before the next run. Then set
`INGEST_MODE=airbyte` and run `deploy/apps.sh up`; the worker triggers the syncs. The
`--warehouse-only` run grants `airbyte_loader` the client's `raw_<slug>` schema (the Console
creates it with the client); run it before the first sync of every new client.

The templates write the raw contract in `docs/decisions.md`: Postgres destination with
"raw tables only" (`disable_type_dedupe`), raw schema `raw_<client>`, connection namespace = the
source name, so streams land in `raw_<client>.<source>_raw__stream_<stream>`.
