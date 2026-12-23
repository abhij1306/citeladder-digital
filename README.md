<h1 align="center">CiteLadder Digital</h1>

<p align="center">
  <strong>Your ad platforms mark their own homework. This checks it against real orders.</strong><br>
  A self-hosted marketing console where AI agents find what to fix across ads, products, marketplaces and email, and a marketer approves every change.
</p>

<p align="center">
  <a href="https://github.com/abhij1306/citeladder-digital/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/abhij1306/citeladder-digital/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue.svg"></a>
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-strict-3178c6.svg">
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#what-you-get">What you get</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#run-it-in-production">Production</a> ·
  <a href="docs/01-architecture.md">Docs</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/revenue-dark.webp">
  <img alt="The Revenue truth screen: ad platforms claim ₹6.1L of revenue, ₹4.8L matches real Shopify orders" src="docs/images/revenue-light.webp">
</picture>

<p align="center"><sub>Meta and Google claim more revenue than the store actually took. All screenshots show the bundled sample data.</sub></p>

## Why

Google, Meta and Amazon are each good at optimising inside their own walls. None of them can see your client's real orders, margins, returns or stock, and they often claim the same sale twice.

CiteLadder Digital puts all of it in one Postgres warehouse. AI agents then look for problems across channels and turn each one into an **Action**: what's wrong, the evidence, the proposed change and how the result will be measured. Nothing touches an ad account or a customer until a person approves it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/action-detail-dark.webp">
  <img alt="An Action with its evidence, reasoning, proposed budget change and measurement plan" src="docs/images/action-detail-light.webp">
</picture>

## What you get

- **Revenue you can trust.** Compare what each ad platform claims with the orders that really match a campaign.
- **12 scheduled AI checks.** They look for over-claimed campaigns, products losing money after ads, tired creatives, budget spikes, wrong prices in listings, low stock, gaps in email and WhatsApp journeys, and more.
- **7 skills to run on demand.** Keyword audit, search-term waste, landing page check, campaign post-mortem, product deep dive, channel mix and a monthly client report.
- **Approve, run, measure.** Approved Meta and Amazon Ads changes run through their APIs. Google Ads changes become a task for a person. Each result is measured afterwards.
- **Marketplaces next to your store.** Sales, fees, ad spend and margin for Amazon and Flipkart, plus report uploads for Blinkit, Zepto, Instamart, Myntra and Nykaa.
- **Competitor ads and ad drafts.** Track what competitors keep running, draft your own ads, and launch them on Meta after approval.
- **One console for many clients.** Each client gets its own database schemas and a read-only agent role. Agents see hashed contact keys, never names, emails or phone numbers.

<table>
  <tr>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/actions-dark.webp"><img alt="Actions ranked by estimated monthly impact" src="docs/images/actions-light.webp"></picture></td>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/marketplaces-dark.webp"><img alt="Marketplaces with sales, fees, ad spend and margin per channel" src="docs/images/marketplaces-light.webp"></picture></td>
  </tr>
  <tr>
    <td align="center"><sub>Actions, ranked by estimated impact</sub></td>
    <td align="center"><sub>Margin after fees and ads, per marketplace</sub></td>
  </tr>
</table>

## Quick start

Try it with a sample client. You don't need any ad accounts or an AI key.

You need [Docker](https://docs.docker.com/get-docker/), Node.js 22.18 or newer (within version 22) and [pnpm](https://pnpm.io/installation) 10.

```sh
git clone https://github.com/abhij1306/citeladder-digital.git
cd citeladder-digital
pnpm install
cp .env.example .env
pnpm stack:up   # Postgres, Redis and mock ad platforms
pnpm db:seed    # sample client with 13 months of orders
pnpm dev
```

Open <http://localhost:3000> and choose **Demo Admin**.

The sample client uses scripted agent runs, so its results are the same every time. To stop everything and delete the sample data, press Ctrl+C and run `pnpm stack:down -- --volumes`.

The development setup uses well-known passwords. Don't expose it to the internet.

## How it works

```mermaid
flowchart LR
  A[Store, ads and<br>marketplaces] --> B[(Postgres<br>warehouse)]
  B --> C[AI checks<br>and skills]
  C -->|Actions with evidence| D{Marketer<br>approves?}
  D -->|Yes| E[Run the change]
  D -->|No| F[Reason goes back<br>to the agent]
  E --> G[Measure<br>the result]
  G --> B
```

Agents read the warehouse through a read-only connection and can only write by raising an Action. The Actions service rejects any Action whose headline numbers aren't in its evidence.

| Part | Built with |
| --- | --- |
| Console | Next.js, Radix UI, Tailwind CSS |
| Worker | Node.js, BullMQ, Redis |
| Data | Postgres 16, Drizzle |
| Agent tools | Model Context Protocol servers for the warehouse, ad platforms and Actions |

[Architecture](docs/01-architecture.md) · [AI layer](docs/03-ai-layer.md) · [Data model](docs/02-data-model.md) · [Security](docs/08-security.md)

## Run it in production

On an Ubuntu 24.04 server (8 vCPU, 32 GB RAM and 200 GB disk recommended):

```sh
sudo deploy/install.sh
```

The installer asks for your settings, generates secrets, starts the stack and sets up backups. You'll need:

- A domain with Cloudflare Tunnel and Cloudflare Access, which handles sign-in.
- An AI model key, set as `ANTHROPIC_API_KEY`, for live agent runs. Model usage is billed to your account.
- Your own API access for each platform you connect, such as Meta, Google Ads or Amazon.

Start with the [installation guide](docs/HANDOVER.md#2-install), then the [operator guide](docs/operator-guide.md).

## Project status

The full workflow runs end to end on sample data and is covered by automated tests. Before you rely on it, know that:

- The checks and skills haven't been tuned against a live AI model yet.
- The platform connections were tested against mock APIs, not real ad accounts. Start with a test account.
- Defaults suit Indian ecommerce: amounts are in rupees and schedules run on India time.

See [known limits](docs/known-limits.md) for the full list.

## License

CiteLadder Digital is released under the [MIT License](LICENSE).

The installer also downloads the tools below from their own publishers. They aren't part of this repository, each has its own license, and **not all of them are open source**. Check the terms before you offer any of them to others as a service.

| Tool | Used for | License |
| --- | --- | --- |
| [Listmonk](https://github.com/knadh/listmonk) | Email | AGPL-3.0 |
| [Chatwoot](https://github.com/chatwoot/chatwoot) (community edition) | WhatsApp inbox | MIT |
| [Twenty](https://github.com/twentyhq/twenty) | CRM | AGPL-3.0, with some commercially licensed files |
| [Postiz](https://github.com/gitroomhq/postiz-app) | Social scheduling | AGPL-3.0 |
| [Metabase](https://github.com/metabase/metabase) | Ad hoc reports | AGPL-3.0 |
| [n8n](https://github.com/n8n-io/n8n) | Customer journeys | Sustainable Use License (source-available) |
| [Airbyte](https://github.com/airbytehq/airbyte) (optional) | Data ingestion | Elastic License 2.0 (source-available) |
| [Redis 7.4](https://github.com/redis/redis) | Job queues | RSALv2 or SSPLv1 (source-available) |
| [Elasticsearch 7.17](https://github.com/elastic/elasticsearch) | Search for Postiz workflows | Elastic License 2.0 or SSPLv1 (source-available) |
| [Postgres](https://www.postgresql.org/about/licence/) with [pgvector](https://github.com/pgvector/pgvector) | Database | PostgreSQL License |
| [Temporal](https://github.com/temporalio/temporal), [Uptime Kuma](https://github.com/louislam/uptime-kuma), [rclone](https://github.com/rclone/rclone) | Workflows, monitoring, backups | MIT |
| [Caddy](https://github.com/caddyserver/caddy), [cloudflared](https://github.com/cloudflare/cloudflared) | Web routing, tunnel | Apache-2.0 |

## Contributing

Bug reports and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first.
