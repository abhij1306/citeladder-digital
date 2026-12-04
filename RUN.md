# How to run the unattended build (owner steps)

You do this once. After step 4 you are not needed until the build finishes.

## 1. Give Claude push access to this repo

Cloud sessions push through the Claude GitHub App. In claude.ai → Settings → Connectors → GitHub, make sure the app is installed on `abhij1306/citeladder-digital` with read and write access.

## 2. Create a cloud environment (claude.ai/code → environment selector → Add environment)

- **Name**: `citeladder-digital`
- **Network access**: **Limited** with "Allow package managers" checked, plus these allowed domains (agents must read current docs):
  ```
  docs.claude.com
  code.claude.com
  platform.claude.com
  ui.shadcn.com
  www.radix-ui.com
  nextjs.org
  orm.drizzle.team
  docs.bullmq.io
  modelcontextprotocol.io
  listmonk.app
  www.chatwoot.com
  developers.chatwoot.com
  twenty.com
  docs.twenty.com
  docs.n8n.io
  docs.postiz.com
  www.metabase.com
  docs.airbyte.com
  shopify.dev
  developers.facebook.com
  developers.google.com
  www.boardui.com
  developers.cloudflare.com
  ```
  (Or choose **Full** if you prefer fewer blocked fetches.)
- **Environment variables**:
  ```
  ANTHROPIC_API_KEY=<your key>   # used by agent tests and the live eval; CI uses the fake runtime
  BASH_DEFAULT_TIMEOUT_MS=600000
  BASH_MAX_TIMEOUT_MS=1800000
  ```
  The Anthropic API key has to be a variable, not a network secret: network secrets are never attached to `api.anthropic.com`.
- **Setup script**: paste the contents of `scripts/cloud-setup.sh`.

## 3. Start the build

Open **Projects** at claude.ai/code (or a single cloud session) on this repo with the `citeladder-digital` environment and send:

```
/build
```

Projects can run several sessions in parallel; the orchestrator in `CLAUDE.md` limits itself to three subagents at a time either way.

## 4. Leave it

Progress is committed after every task in `docs/progress.md`. If a session ends (idle expiry, limits), start a new one on the same environment and send:

```
/build resume
```

## 5. When it finishes

Read `docs/HANDOVER.md`. Then on your host (Ubuntu 24.04, 8 vCPU / 32 GB, plus Airbyte host or `--single-host`):

```
git clone https://github.com/abhij1306/citeladder-digital && cd citeladder-digital
sudo ./deploy/install.sh
```

Then connect real Shopify, Google Ads, Meta, WhatsApp and CiteLadder accounts per `docs/operator-guide.md`.

## Usage note

Cloud sessions count toward your Claude plan's usage limits; a multi-day build uses a lot. Agent tests that call Claude use `ANTHROPIC_API_KEY` and are billed to that API account.
