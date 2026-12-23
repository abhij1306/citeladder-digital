import { DEMO_CLIENT_SLUG, localDate, type MarketplaceChannel, type SalesChannel } from "@citeladder/core";
import { channelProducts, hasProducts, productsData, type ChannelMix, type InsightQuery } from "@citeladder/db";
import {
  Badge,
  Button,
  Card,
  CardFlush,
  CardHeader,
  EmptyState,
  KpiRow,
  PageFrame,
  PageHeader,
  Stat,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Value,
} from "@citeladder/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { SummaryBanner } from "@/components/summary-banner";
import { requireClient } from "@/lib/clients";
import { database } from "@/lib/db";
import { insightWindow } from "@/lib/insights";
import { productsView, type ProductRowView, type ProductsView } from "@/lib/products";
import { CostUpload } from "./cost-upload";
import { RunSkillLink } from "@/components/run-skill-link";
import { ChannelFilter } from "@/components/channel-filter";
import { channelScope } from "@/lib/channel-scope";
import { ChannelProductsTable } from "@/components/channel-products";
import {
  channelKpis,
  channelName,
  channelParam,
  channelProductRows,
  isMarketplace,
  type ChannelProductView,
} from "@/lib/marketplaces";

export const metadata: Metadata = { title: "Products" };

const NUMERIC_HEADS = ["MRP", "Units", "Revenue", "Ad spend", "Margin after ads", "Stock", "Returns"] as const;

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function ProductRow({ row }: Readonly<{ row: ProductRowView }>) {
  return (
    <TableRow>
      <TableCell identity>
        <span className="block truncate font-medium" title={row.title}>
          {row.title}
        </span>
      </TableCell>
      <TableCell numeric>{row.mrp}</TableCell>
      <TableCell numeric>{row.units}</TableCell>
      <TableCell numeric>{row.revenue}</TableCell>
      <TableCell numeric>
        <Value value={row.adSpend} />
      </TableCell>
      <TableCell numeric className={row.loss ? "text-negative" : undefined}>
        <Value value={row.margin} />
      </TableCell>
      <TableCell numeric>
        <Value value={row.stock} />
      </TableCell>
      <TableCell numeric>
        <Value value={row.returns} />
      </TableCell>
      <TableCell>
        {row.aiSays === null ? (
          <span className="sr-only">No Action</span>
        ) : (
          <a
            href={row.aiSays.href}
            className="relative inline-flex rounded-xs"
            aria-label={`AI says: ${row.aiSays.word}`}
          >
            <Badge tone="ai">{row.aiSays.word}</Badge>
          </a>
        )}
      </TableCell>
    </TableRow>
  );
}

function ProductsTable({ rows }: Readonly<{ rows: readonly ProductRowView[] }>) {
  return (
    <Card aria-labelledby="products-margin">
      <CardHeader titleId="products-margin" title="Products by margin after ads" meta="Highest margin first" />
      <CardFlush>
        <Table minWidth={1040}>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead identity className="min-w-60">
                Product
              </TableHead>
              {NUMERIC_HEADS.map((head) => (
                <TableHead key={head} numeric>
                  {head}
                </TableHead>
              ))}
              <TableHead>AI says</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <ProductRow key={row.key} row={row} />
            ))}
          </TableBody>
        </Table>
      </CardFlush>
    </Card>
  );
}

function ShopifyProducts({ view }: Readonly<{ view: ProductsView }>) {
  return (
    <>
      {view.summary === null ? null : <SummaryBanner summary={view.summary} />}
      <KpiRow>
        {view.kpis.map((kpi) => (
          <Stat key={kpi.label} label={kpi.label} value={<Value value={kpi.value} spelled />} hint={kpi.hint} />
        ))}
      </KpiRow>
      <ProductsTable rows={view.rows} />
    </>
  );
}

function ChannelProducts({
  channel,
  row,
  rows,
  window,
}: Readonly<{
  channel: MarketplaceChannel;
  row: ChannelMix | undefined;
  rows: readonly ChannelProductView[];
  window: string;
}>) {
  return (
    <>
      <KpiRow>
        {channelKpis(row, { channel, window }).map((kpi) => (
          <Stat key={kpi.label} label={kpi.label} value={<Value value={kpi.value} spelled />} hint={kpi.hint} />
        ))}
      </KpiRow>
      <Card aria-labelledby="channel-products">
        <CardHeader
          titleId="channel-products"
          title={`Products on ${channelName(channel)}`}
          meta="Lowest margin first"
        />
        <CardFlush>
          {rows.length === 0 ? (
            <EmptyState title="No sales in this period">
              Products appear after the first order on this channel.
            </EmptyState>
          ) : (
            <ChannelProductsTable label={`Margin per product on ${channelName(channel)}`} rows={rows} />
          )}
        </CardFlush>
      </Card>
    </>
  );
}

async function loadProducts(scope: InsightQuery, channel: SalesChannel) {
  if (!isMarketplace(channel)) {
    const data = await productsData(database(), scope);
    return { kind: "shopify" as const, hasProducts: data.hasProducts, data };
  }
  const [known, sold] = await Promise.all([
    hasProducts(database(), scope.clientId),
    channelProducts(database(), { ...scope, channel }),
  ]);
  return { kind: "marketplace" as const, hasProducts: known, channel, sold };
}

export default async function ProductsPage({ params, searchParams }: Readonly<PageProps<"/c/[client]/products">>) {
  const [{ client: slug }, query] = await Promise.all([params, searchParams]);
  const client = await requireClient(slug);
  const period = single(query["period"]);
  const channel = channelParam(single(query["channel"]));
  const months = insightWindow(period, {
    today: localDate(new Date(), client.timezone),
    timeZone: client.timezone,
  });
  const scope = { clientId: client.id, timeZone: client.timezone, period: months.period };
  const [products, menu] = await Promise.all([
    loadProducts(scope, channel),
    channelScope(database(), { ...scope, channel }),
  ]);
  const sample = client.id === DEMO_CLIENT_SLUG ? " · Sample data" : "";
  const view =
    products.kind === "shopify" && products.hasProducts
      ? productsView(products.data, { clientId: client.id, timeZone: client.timezone, window: months })
      : null;
  const meta =
    products.kind === "marketplace"
      ? `${months.label} · ${channelName(products.channel)} after fees and ads`
      : view?.meta;
  return (
    <PageFrame
      header={
        <PageHeader
          title="Products"
          crumbs={[{ label: client.name, href: `/c/${client.id}` }, { label: "Insights" }]}
          meta={meta === undefined ? undefined : `${meta}${sample}`}
          actions={
            <>
              <RunSkillLink clientId={client.id} />
              {menu.channels.length > 1 ? (
                <ChannelFilter
                  path={`/c/${client.id}/products`}
                  current={channel}
                  channels={menu.channels}
                  period={period}
                />
              ) : null}
              {products.hasProducts ? <CostUpload clientId={client.id} /> : null}
            </>
          }
        />
      }
    >
      {products.kind === "marketplace" ? (
        <ChannelProducts
          channel={products.channel}
          row={menu.row}
          rows={channelProductRows(products.sold)}
          window={months.label}
        />
      ) : null}
      {view === null ? null : <ShopifyProducts view={view} />}
      {products.kind === "marketplace" || products.hasProducts ? null : (
        <Card>
          <EmptyState
            title="No products yet"
            action={
              <Button asChild variant="primary">
                <Link href={`/c/${client.id}/settings`}>Open Connections and agents</Link>
              </Button>
            }
          >
            Products and their margin after ads fill in after the first Shopify sync. Upload a cost sheet once they are
            here.
          </EmptyState>
        </Card>
      )}
    </PageFrame>
  );
}
