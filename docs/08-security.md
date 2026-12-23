# 08 — Security, privacy and consent

The agency running this tool processes client customers' data on the client's behalf: the client is the data fiduciary, the agency the processor under India's DPDP Act 2023. The DPDP Rules were notified on 14 November 2025 with phased compliance; notice, consent and security duties apply from 13 May 2027. Build to them now.

## Requirements

1. **Access**: Cloudflare Access in front of everything; app-level roles `admin`, `marketer`; every write in `audit_log`.
2. **Data minimisation for AI**: `c_<client>` stores `contact_key = HMAC-SHA256(email or phone, per-client salt)`. No names, emails or phone numbers in any table agents can read, in prompts, or in logs. Plain contact details stay in Twenty and Shopify; the Console fetches them on demand for admins only.
   Creators are not customers and have no Twenty or Shopify record, so their email and phone are sealed in `core.creators.contact_sealed` (AES-256-GCM) with `CREATOR_CONTACT_KEY`, which only the Console holds and which opens no platform token. Marketers can enter details, only admins can open them, each view is in `audit_log`, and archiving a creator erases them.
3. **Per-client isolation**: agent DB role `agent_ro_<client>` can read only its schema; warehouse-mcp sets `search_path` and role per session; a test proves cross-client reads fail. Marketplace tables and views live in `c_<client>` like every other warehouse table, under the same grants (agent role and `warehouse_reader`), with a test per new table.
4. **Consent**: email and WhatsApp sends only to contacts with a stored opt-in, source and timestamp; opt-outs from any engine sync to Twenty and `contacts` within an hour; adapters refuse sends to segments containing non-consented contacts.
   Team messages (alerts and the daily summary) go only to people an admin listed. Their email or phone is kept in `core.alert_recipients`, which agents cannot read, and is never logged. The messages hold totals, product names and Action titles, never customer details.
5. **Platform tokens**: least privilege; Meta write scope used only by `execute_action`; encrypted at rest; rotation reminder at 90 days on Connections.
6. **Execution safety**: only approved Actions execute; execution re-checks the proposal against current state (budget still as expected) and aborts with a note if it drifted.
7. **Retention**: raw data 25 months; client offboarding deletes schemas, engine containers' client data and backups older than 30 days.
8. **Secrets**: account credentials entered in the Console (admins only) are sealed at once in `core.secrets` with `SECRETS_PUBLIC_KEY`. The Console cannot open them: only the worker and the platform gateway hold `APP_ENCRYPTION_KEY`. They are never returned to the browser, logged or written to `audit_log`; each change, test and disconnect is audited. Never committed; `.env.example` lists every variable with a comment. Gitleaks runs in CI.
9. **Dependencies**: pinned; `pnpm audit` in CI (fail on high/critical in production deps).
10. **Marketplace data**: no buyer personal data from marketplaces is stored; order lines keep product, quantity, price and fees, and orders a state-level region (a CHECK refuses customer keys and landing data on marketplace orders). Amazon restricted buyer data is never requested. Marketplace credentials are sealed like platform tokens.
