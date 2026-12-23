# Operator guide

A runbook for the admin who runs CiteLadder Digital in production. Install and first steps are in [`HANDOVER.md`](HANDOVER.md). Limits are in [`known-limits.md`](known-limits.md).

Conventions:

- The install directory is `/opt/citeladder-digital` (`--dir` on every script changes it). Settings live in `/opt/citeladder-digital/.env` (mode 600).
- Commands run as root from the repository checkout that was used to install.
- `deploy/apps.sh` wraps `docker compose` for the production stack: `up`, `build`, `pull`, `down`, `exec`, `restart`, `ps`, `logs`, `config`.
- `<slug>` is the client id (`[a-z0-9_]`, 2 to 32 characters), accepted by both the Console and the engine bootstrap. `<SLUG>` is the same id in upper case, used as an env suffix: client `acme_home` uses `META_PAGE_ID_ACME_HOME`.
- Never paste a token on the command line. Read it into a variable first: `read -rs T` (then paste and press Enter), and pipe `"$T"` into the command.

## Everyday checks

| What | How |
| --- | --- |
| Services healthy | `sudo deploy/apps.sh ps`; Uptime Kuma at `https://status.<domain>` |
| Worker logs (JSON, start/finish/counts per job) | `sudo deploy/apps.sh logs --since 1h worker` |
| Stored tokens and their age | `sudo deploy/apps.sh exec worker node src/bin/secrets.ts list` (`rotate` marks tokens older than 90 days) |
| Backup timers | `systemctl list-timers 'citeladder-*'`; failures post to `SLACK_WEBHOOK_URL` |
| Who changed what | Console → Admin → Audit log |

Schedules run in Asia/Kolkata (`docs/02-data-model.md`, `docs/03-ai-layer.md`). Client time zones are used for display and period boundaries only.

| Worker job | When | Writes |
| --- | --- | --- |
| `ingest_shopify` → `refresh` → `match_orders` | hourly :05 | orders, products, contacts, order attribution |
| `ingest_ads` | daily 04:00 | ad stats |
| `pull_engines` | hourly :20 | Listmonk, Chatwoot, Twenty, n8n and Postiz stats |
| `pull_citeladder` | Monday 05:00 | `visibility_weekly` (Home's AI answers row, `paid_vs_ai_answers`) |
| `pull_ga4` | daily 04:30 | Visits by landing page, device and event (Landing pages screen) |
| `check_connections` | hourly :35 and when a connection is added | Connections state, last good check and error |
| `evaluate_alerts` | hourly :50, 08:50 to 21:50 | Alerts, and messages to the people listed for them |
| `daily_summary` | daily 09:00 | The daily summary to the people listed for it |
| `pull_competitor_ads` | daily 03:30 (needs the SearchApi key or `META_AD_LIBRARY_TOKEN`) | Competitor ads from SearchApi or the Meta Ad Library |
| `update_segments` | hourly :45, after each refresh and engine pull, and when a segment rule is saved | Segment members and counts for rules on warehouse fields |
| `attribute_flows` | after each refresh and engine pull | Flow orders and revenue (Flows screen) |
| `actions_sweep` | every 5 minutes | Action execution and measurement |

## Users

The first admin comes from `ADMIN_EMAIL`. `db:migrate` creates it on every start, so changing `ADMIN_EMAIL` and running `sudo deploy/apps.sh up` adds another admin. Use Console → Admin → Invite a user for the others (roles `admin` and `marketer`). Each address must also be allowed by the Cloudflare Access policy. Deactivate leavers in Admin and remove them from Access.

## Add a client

1. Console → Admin → **Add a client**: name, client id (`<slug>`, which cannot be changed later) and time zone (default Asia/Kolkata). This creates `raw_<slug>`, `c_<slug>`, the agent role `agent_ro_<slug>`, the default checks with their schedules, and an audit row.
2. Create the client's engine containers: a Listmonk list, an n8n tag `client:<slug>`, a Twenty workspace, a Chatwoot account, a Postiz organisation and a Metabase collection.

   ```sh
   sudo ENGINE_EXEC_SCRIPT=deploy/apps.sh bash deploy/engines/bootstrap.sh mail flows crm wa social bi \
     --client <slug> --env-file /opt/citeladder-digital/.env --non-interactive
   ```

   List only the engines in `ENGINES`. The script is safe to re-run. The Twenty workspace is named with hyphens for underscores (`acme-home` for `acme_home`); everything else uses the client id. It writes `TWENTY_API_KEY_<SLUG>`, `CHATWOOT_ACCOUNT_ID_<SLUG>` and `POSTIZ_API_KEY_<SLUG>` to `.env`.
3. Seal the new tokens and recreate the worker so it loads them and the new `CHATWOOT_ACCOUNT_ID_<SLUG>`. Either run `sudo deploy/upgrade.sh`, which also backs up and rebuilds, or run:

   ```sh
   grep -E '^(TWENTY|POSTIZ|CHATWOOT|LISTMONK|N8N)_' /opt/citeladder-digital/.env \
     | sudo deploy/apps.sh exec worker node src/bin/secrets.ts import
   sudo deploy/apps.sh up --force-recreate worker
   ```

4. With Airbyte, run `sudo deploy/airbyte/install-airbyte.sh --warehouse-only` so the loader can write `raw_<slug>`. Then connect the client's sources (next section).
5. Open the client in the Console. Screens show "not connected" or "not measured" until data arrives. Nothing is invented.

### Per-client settings

The worker reads some non-secret values per client: `META_AD_ACCOUNT_<SLUG>`, `META_PAGE_ID_<SLUG>`, `N8N_FLOW_SETTINGS_<SLUG>`, `N8N_FLOW_CREDENTIALS_<SLUG>` and `CHATWOOT_ACCOUNT_ID_<SLUG>`. Keep them in `.env` like every other setting. Write JSON values in single quotes, for example `N8N_FLOW_CREDENTIALS_ACME_HOME='{"shopify":"12","chatwoot":"13","listmonk":"14","meta":"15"}'`.

Every `deploy/apps.sh` command copies exactly those lines from `.env` to `/opt/citeladder-digital/client-settings.env` (mode 600), and only the worker container loads that file. Tokens never go there: they are sealed in `core.secrets`. After changing a value, run `sudo deploy/apps.sh up`, which recreates the worker when the file changed. `restart` does not reload it. Do not edit `client-settings.env` by hand, because the next `apps.sh` command overwrites it.

Archive a client from the row menu in Admin. Offboarding rules (delete schemas, engine data and backups older than 30 days) are in `docs/08-security.md`. Deleting is a manual step today (see `known-limits.md`).

## Connect real accounts

**Shopify, Meta Ads and Google Ads** are connected in the Console by an admin. A new client opens on the **Connect accounts** list, which also shows on Connections and agents until the store and one ad account have loaded. Press Connect, follow the steps in the form, and choose **Save and test**. The result lists each check: sign-in, permissions, account, currency (INR only) and time zone. When it passes, up to 400 days load in the background, newest ad days first, and nothing restarts. Manage shows progress, the last error and the date the credentials were set, and lets an admin test again, replace the credentials or disconnect. Credentials are sealed in `core.secrets` and are never shown again. The worker must be running, and it checks each connection every hour.

A client's store or ad accounts listed in `AIRBYTE_CONNECTIONS` keep loading through Airbyte, and a direct test says so. The Airbyte steps below are only for installs that use it: choose **Use Airbyte** in Add connection to record such an account.

**Other sources** have two parts. The credential goes where the engine or worker reads it: `core.secrets` or the engine's own UI. The record goes in Connections and agents → **Add connection** (admins only). The worker checks it right after it is saved and every hour: Healthy, Needs attention (the error shows on hover) or Off (settings missing; the hover names the variables to set). GA4 and WhatsApp show Healthy once fresh data reaches the warehouse.

### Approvals to request early

| Platform | What to request | Why |
| --- | --- | --- |
| Meta | Business Verification, then App Review for Advanced access to `ads_read` and `ads_management`, then Full access for the Marketing API (Meta asks for 500 successful calls in 15 days) | Without them the app reads only ad accounts your own business owns, slowly. Lead forms also need `leads_retrieval`, `pages_show_list`, `pages_read_engagement` and `pages_manage_ads`, and lead access to the Page in Meta Business settings |
| Google | Explorer or Basic access to the Google Ads API for one Google Cloud project (Basic needs brand verification). Developer tokens were retired on 2026-09-09 | A new project reads test accounts only |
| Shopify | Nothing for an app made inside the client's own organization, apart from selecting protected customer data (email, phone). An app made as a Partner needs approval for `read_all_orders` | Without `read_all_orders` only the last 60 days load |

### Shopify

1. In the client's own Shopify organization, create an app in the Dev Dashboard and follow the steps in the Connect Shopify form.
2. Airbyte only: fill `shopify_shop` and `shopify_api_password` in a copy of `deploy/airbyte/templates/values.example.json`, kept outside the repository. Then, as in `deploy/airbyte/README.md` step 3:

   ```sh
   set -a; . /opt/citeladder-digital/.env; set +a
   pnpm --filter @citeladder/ingest airbyte:connect --client <slug> --source shopify --values /abs/path/values.json
   ```

   Replace `AIRBYTE_CONNECTIONS` in `.env` with the value it prints, set `INGEST_MODE=airbyte` and run `sudo deploy/apps.sh up`.
3. Flows: create a Shopify credential in n8n (`https://flows.<domain>`) and register Shopify webhooks to the flow's `https://flows.<domain>/webhook/...` path. That path bypasses Access, so the worker checks each webhook's `X-Shopify-Hmac-Sha256` first and refuses it (401) unless it matches. Seal the Shopify app's client secret (the key that signs its webhooks) once per client: `printf '%s' '<client secret>' | sudo deploy/apps.sh exec worker node src/bin/secrets.ts put SHOPIFY_CLIENT_SECRET_<SLUG>`. Put the n8n credential ids in `N8N_FLOW_CREDENTIALS_<SLUG>` (JSON with `shopify`, `chatwoot`, `listmonk`, `meta`) and the flow settings in `N8N_FLOW_SETTINGS_<SLUG>`. Approved `create_flow` Actions are refused until both are set.

### Google Ads (read only)

1. In a Google Cloud project with Google Ads API access, create a service account, add its email as a user in the client's Google Ads account, and paste its key in the Connect Google Ads form.
2. Airbyte only: fill the `google_*` values, run the same `airbyte:connect` command with `--source google_ads`, and update `AIRBYTE_CONNECTIONS` as for Shopify.
3. Agents read Google Ads through the platform MCP gateway, which uses the account connected in the Console within a minute. Without one, set in `.env`, once per install: `GOOGLE_ADS_CLIENT_ID`, `GOOGLE_ADS_CLIENT_SECRET` (and `GOOGLE_ADS_LOGIN_CUSTOMER_ID` when access goes through a manager account); per client: `GOOGLE_ADS_CUSTOMER_ID_<SLUG>` and `GOOGLE_ADS_REFRESH_TOKEN_<SLUG>`. Run `sudo deploy/upgrade.sh` (it seals the tokens) or `sudo deploy/apps.sh up` after changing only the ids. Without them the Google Ads tools answer "not connected" for that client.

### Meta Ads (read, plus approved writes and launches)

1. In Business Manager, create a system user with `ads_management` on the client's ad account and page, and keep its access token. The write scope is used only by `execute_action` and `launch_ads`.
2. Airbyte only: fill `facebook_account_ids` (without `act_`) and `facebook_access_token`, then run the same `airbyte:connect` command with `--source facebook_marketing`.
3. Approved changes and launches use the account, token and page connected in the Console at once. For an account not connected there, set in `.env`
   - `META_GRAPH_BASE_URL=https://graph.facebook.com/v27.0` (once per install)
   - `META_ACCESS_TOKEN_<SLUG>` (sealed by `upgrade.sh`, or with `secrets.ts put`)
   - `META_AD_ACCOUNT_<SLUG>` (`act_<id>` or `<id>`)
   - `META_PAGE_ID_<SLUG>` (the page new ads run as; launches are refused without it)

   `META_GRAPH_BASE_URL` goes to the worker directly. The account and page ids reach it through `client-settings.env` (see "Per-client settings"). Run `sudo deploy/apps.sh up` after setting them.
4. Competitor ads (install level): `META_AD_LIBRARY_TOKEN` from an identity-verified Meta app, optionally `META_AD_LIBRARY_COUNTRIES`. This feed has ordinary ads only if they reached the EU, the UK or Brazil. For ads that run only in India, add the SearchApi key under Admin, Service keys (used from the next pull, no restart), or set `SEARCHAPI_API_KEY` in `.env` and run `sudo deploy/upgrade.sh`, which seals it; `SEARCHAPI_COUNTRY` defaults to `IN`. SearchApi is a paid service that collects from Meta's public Ad Library, and Meta's terms restrict automated collection without its permission, so check that you accept this before turning it on. To turn it off, remove the key under Admin, Service keys, and clear it in `.env` if it was set there, or set `SEARCHAPI_ENABLED=false` in `.env` and run `sudo deploy/apps.sh up`. Clearing it only in `.env` does not, because the sealed copy stays in use.
   Each competitor needs a page ID (Competitor ads, Competitors, Edit). One competitor uses 1 to 3 requests a day.

Every Meta write re-reads current state first, and stops with a note when the budget or status has drifted since approval.

### WhatsApp

WhatsApp goes through each client's Chatwoot account. No WhatsApp token is held by the worker.

1. In Meta Business Manager, set up the WhatsApp Business account and phone number, approve the message templates, and create a system user token with WhatsApp permissions.
2. In Chatwoot (`https://wa.<domain>`, the client's account), add a **WhatsApp** inbox of the WhatsApp Cloud type with the phone number id, the business account id and that token. Set the webhook in the Meta app to Chatwoot's `https://wa.<domain>/webhooks/whatsapp/...` URL (it bypasses Access) with the verify token Chatwoot shows.
3. Connections → Add connection → WhatsApp Business (phone number id) and Chatwoot inbox (inbox id).
4. Sends go only to contacts with a stored WhatsApp opt-in (`docs/08-security.md`). Flows also re-check consent in Shopify before each send.

### GA4 and CiteLadder

Agents read both through the platform MCP gateway (`https://mcp.<domain>/platform/...`). GA4: an OAuth client with the Analytics read-only scope in `.env` as `GA4_CLIENT_ID` and `GA4_CLIENT_SECRET`, and per client `GA4_PROPERTY_ID_<SLUG>` and `GA4_REFRESH_TOKEN_<SLUG>`. CiteLadder: `CITELADDER_API_BASE`, `CITELADDER_API_TOKEN` and per client `CITELADDER_PROJECT_ID_<SLUG>`. The worker reads the same GA4 settings once a day for the Landing pages screen. That screen needs the site to send GA4's standard events: `view_item`, `add_to_cart`, `begin_checkout` and `purchase` for a store, `form_start` and `generate_lead` for a lead generation client, plus a custom `click_to_call` event for phone links. A step whose event never arrives shows as not measured. Set the GA4 property's time zone to the client's, because GA4 cuts days in its own. Run `sudo deploy/upgrade.sh` to seal the tokens, then add the connections with the property id and the CiteLadder project id. Call each tool once for a test client and check the `platform tool` lines in `deploy/apps.sh logs platform-mcp`. The Console does not read CiteLadder visibility yet, so Home's AI answers row stays "not connected". The worker's weekly visibility pull (`pull_citeladder`) uses the same `CITELADDER_API_BASE` and `CITELADDER_API_TOKEN`; the project id is the connection's external ref. Home's AI answers row then shows the latest mention rate; without them it stays "not connected".

### Email (Listmonk) and social (Postiz)

- Listmonk sends through the SMTP server from install (`SMTP_*`). To change it, edit `.env` and re-run `sudo deploy/install.sh`. Add the connection with the client's list id.
- Postiz: in `https://social.<domain>`, open the client's organisation and connect Instagram and Pinterest there (OAuth in the Postiz UI). Add the connection with the organisation id.

### Alerts and the daily summary

Alerts are raised for every client without any setup, except the goal alert, which needs a goal for the current month on **Goals and plan** and a week of data. Messages go out only to the people an admin adds on the client's **Alerts** screen, and only once a channel is set up:

- **Email**: set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD` and `SMTP_FROM` in `/opt/citeladder-digital/.env`, then `sudo deploy/apps.sh up`. Port 465 uses TLS from the start; any other port must offer STARTTLS.
- **WhatsApp**: use a WhatsApp Business number of your own on the Cloud API, not a client's. Create a template named `team_update` (category Utility) with three body variables, for example `{{1}}`, a new line, `{{2}}`, a new line, `Open: {{3}}`. They are the title, the details and the Console link. When Meta has approved it, set `ALERT_WHATSAPP_PHONE_ID` (and `ALERT_WHATSAPP_TEMPLATE` or `ALERT_WHATSAPP_LANGUAGE` if they are not `team_update` and `en`), seal the token under `WHATSAPP_ALERTS_TOKEN` like the other tokens, and set `META_GRAPH_BASE_URL`. Meta charges for each template message.

Then add yourself on the Alerts screen and press **Send test**. The Last message column shows whether it went out, or why not. Add only team members who agreed to get these messages.

### Agent runtime

Set `ANTHROPIC_API_KEY` in `.env` and run `sudo deploy/install.sh` (it switches `AGENT_RUNTIME` to `managed` and sets the public MCP URLs when a tunnel exists). Optional: `AGENT_MODEL`, `AGENT_MAX_RUN_SECONDS`, `AGENT_USD_PER_MILLION_TOKENS_CAP`, `INR_PER_USD`. Then run the live eval once from a checkout with the same key: `AGENT_RUNTIME=managed pnpm --filter @citeladder/agents eval -- --live`. It needs public URLs for the MCP servers and the mock server (`docs/03-ai-layer.md`, "Check files and scenarios (as built)"). Record the result in `docs/eval-report.md`.

## Rotate tokens

Platform and engine tokens are sealed in `core.secrets` with `APP_ENCRYPTION_KEY`. Only the worker and the platform gateway hold that key. The Console holds `SECRETS_PUBLIC_KEY`, which can seal a credential but never open one; `install.sh` and `upgrade.sh` make it from `APP_ENCRYPTION_KEY` on every run. A token older than 90 days shows `rotate` in `secrets.ts list`.

1. Create the new token on the platform. Keep the old one working until step 3 is done.
2. Store it:

   ```sh
   read -rs T
   printf '%s' "$T" | sudo deploy/apps.sh exec worker node src/bin/secrets.ts put META_ACCESS_TOKEN_<SLUG>
   unset T
   sudo deploy/apps.sh restart worker
   ```

   A value put this way is not overwritten by later `upgrade.sh` imports from `.env`. `upgrade.sh` and `install.sh` import every token name the worker stores (`META`, `GOOGLE_ADS`, `SHOPIFY`, `GA4`, `LISTMONK`, `CHATWOOT`, `N8N`, `TWENTY`, `POSTIZ`, `WHATSAPP` and `CITELADDER`). Also update or delete the old line in `.env` so the two do not disagree.
   The media generator credential (for Higgsfield, the sign-in token) is never kept in `.env`. Rotate it with `printf '%s' '<new token>' | sudo deploy/apps.sh exec worker node src/bin/media-generator.ts token`. The next generation uses it; no restart is needed. When the provider's sign-in expires, sign in again and pipe the new token the same way.
   To turn on AI videos with Runway, create an API key at dev.runwayml.com, buy credits there, then open Admin, Service keys, AI videos and enter the key, the model, the length, what one video costs you and the limits for each client. It works from the next video, with no restart. Turn off in the same place removes the key. Runway charged US$0.01 a credit on 2026-12-23, plus tax:

   | Model | Seconds allowed | Credits a second at 720 × 1280 |
   | --- | --- | --- |
   | `gemini_omni_flash_1.2` | 3 to 15 | 7, plus 1 for a starting picture |
   | `gen4.5` | 2 to 10 | 12 |
   | `kling3.0_standard` | 3 to 15 | 13, with sound |
   | `seedance2_mini` | 4 to 15 | 15 |
   | `veo3.1_fast` | 4, 6 or 8 | 15, with sound |
   | `seedance2_fast` | 4 to 15 | 24 |

   Check the current prices at docs.dev.runwayml.com/guides/pricing before you set the cost and limits.
3. For an account connected in the Console, use Manage → Replace credentials. For tokens Airbyte uses (Shopify, Google, Meta), update `values.json` and re-run `airbyte:connect` for that source. The re-run updates the existing source.
4. Engine credentials (Chatwoot WhatsApp token, n8n credentials, Postiz channels) are rotated in the engine's own UI.
5. Revoke the old token. Check the next run of the worker job that uses it in the logs.

Metabase reads the warehouse as `warehouse_reader`: SELECT on the `c_<client>` reporting schemas only, read-only sessions, no access to `core` or `raw_<client>`. `install.sh` and `upgrade.sh` generate `WAREHOUSE_READER_PASSWORD`, `db:migrate` sets the role's password and grants, and `upgrade.sh` re-points Metabase's warehouse connection. To rotate it, change `WAREHOUSE_READER_PASSWORD` in `.env`, delete the `METABASE_WAREHOUSE_PASSWORD` line and run `sudo deploy/upgrade.sh`. Temporal logs in as `temporal` (`ENGINE_DB_PASSWORD_TEMPORAL`), which owns only its database.

If the Console says that `SECRETS_PUBLIC_KEY` is not set, or a test says that stored credentials cannot be opened, run `sudo deploy/upgrade.sh`. Accounts that are already connected keep working when only the public key is missing. A failed upgrade goes back to the old Console with the key it had, so saving keeps working (`deploy/console-before-split.yaml`). Credentials sealed before this split stay as they are and still open. Going back to a version from before the split needs credentials saved since then to be entered again.

Install-level secrets (`POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `MCP_RUN_TOKEN_SECRET`, engine secrets) are generated by `install.sh`. Do not rotate `APP_ENCRYPTION_KEY`, `CONTACT_KEY_SECRET` or `CREATOR_CONTACT_KEY` in place: the first seals every stored token, the second keys every `contact_key`, and the third seals creators' contact details. Changing either needs a re-seal or re-key migration, which does not exist yet.

## Backups and restore

`citeladder-backup.timer` runs `deploy/backup/backup.sh` at 21:00 UTC (02:30 IST). It writes a `pg_dumpall` as the postgres superuser (`postgres.sql.gz`), a per-table row-count manifest (`tables.tsv`), a tar of each engine volume, and sha256 sums. The set goes to `<bucket>/<BACKUP_S3_PREFIX>/<UTC stamp>/`, or to `BACKUP_LOCAL_DIR` without a bucket, and is kept `BACKUP_KEEP_DAYS` (30). `citeladder-restore-test.timer` runs `restore-test.sh` on Sundays and restores into a throwaway container without touching live data. `upgrade.sh` also writes `backups/pre-upgrade-<stamp>.sql.gz`.

`.env` is not in the set. Keep a copy in the password manager.

### Restore for real

1. Fetch and verify the set. `--keep` leaves it on disk:

   ```sh
   sudo deploy/backup/restore-test.sh --set <UTC stamp> --keep
   ```

   It ends with `restore test passed: set <stamp>, ...`. The verified set is kept in a new `/opt/citeladder-digital/backups/restore-test.<random>/set/` directory, and a scratch container named `citeladder-restore-test-*` is left running. Remove it with `docker rm -f` when done. Pin the set directory and the compose project name for the next steps. Pick the newest directory, and remove older `restore-test.*` directories first so only one set is on disk:

   ```sh
   SET="$(ls -dt /opt/citeladder-digital/backups/restore-test.*/set | head -n 1)"
   P="$(sed -n 's/^COMPOSE_PROJECT_NAME=//p' /opt/citeladder-digital/.env)"; P="${P:-citeladder}"
   ls "$SET"    # postgres.sql.gz, tables.tsv, volumes/, sha256 sums
   ```

2. Make sure `/opt/citeladder-digital/.env` is the one that matches the backup (same `APP_ENCRYPTION_KEY`, `CONTACT_KEY_SECRET`, `CREATOR_CONTACT_KEY` and passwords). Restore it from the password manager on a new host.
3. Stop the stack and replace the database volume:

   ```sh
   sudo deploy/apps.sh down
   docker volume rm "${P}_postgres-data"
   sudo deploy/apps.sh up postgres
   gunzip -c "$SET/postgres.sql.gz" | sudo deploy/apps.sh exec postgres psql -U postgres -d postgres
   ```

   The errors `role "postgres" already exists` and `database "citeladder" already exists` are expected. Any other `ERROR` line needs a look.
4. Restore engine volumes while the stack is down. Do this for each `$SET/volumes/<name>.tar.gz` you need, for example `n8n-data`, `chatwoot-data`, `twenty-data`, `postiz-uploads`, `competitor-assets`, `uptime-kuma-data` or `redis-data`:

   ```sh
   sudo deploy/apps.sh down
   docker run --rm -v "${P}_<name>:/data" -v "$SET/volumes:/in:ro" \
     <POSTGRES_IMAGE> sh -c 'find /data -mindepth 1 -delete && tar -xzf /in/<name>.tar.gz -C /data'
   ```

   `<POSTGRES_IMAGE>` is the value in `deploy/versions.env`; any image with `sh` and `tar` works.
5. Start everything: `sudo deploy/apps.sh up`. Migrations run first, and the worker reloads the sealed tokens. Check `apps.sh ps`, sign in, and open a client's Home and Actions.
6. Remove the downloaded set: `sudo rm -rf /opt/citeladder-digital/backups/restore-test.*`.

To roll back a failed upgrade, `upgrade.sh` already restores the previous images and settings and prints the exact `gunzip | psql` command for its pre-upgrade dump.

## Upgrade and uninstall

- Upgrade: `git pull` then `sudo deploy/upgrade.sh`.
- Uninstall: `sudo deploy/uninstall.sh` removes containers and timers and keeps data; `--purge` also deletes every volume, the images and the install directory with its `.env`. That directory holds local backups (`backups/nightly` when no bucket is set) and the pre-upgrade dumps, so copy them off first.
