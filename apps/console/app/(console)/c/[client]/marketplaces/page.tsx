import { DEMO_CLIENT_SLUG, localDate } from "@citeladder/core";
import { marketplaceDataDays, marketplacesData } from "@citeladder/db";
import {
  Badge,
  Button,
  Card,
  CardFlush,
  CardHeader,
  EmptyState,
  PageFrame,
  PageHeader,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Text,
  Value,
} from "@citeladder/ui";
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { ChannelProductsTable } from "@/components/channel-products";
import { MarketplaceAdsTable } from "@/components/marketplace-ads";
import { requireClientWith } from "@/lib/clients";
import { database } from "@/lib/db";
import { PeriodFilter } from "@/components/period-filter";
import { formatCount, insightWindow } from "@/lib/insights";
import {
  adRows,
  channelCards,
  channelProductRows,
  importRows,
  listingRows,
  type ChannelCardView,
} from "@/lib/marketplaces";
import { single } from "@/lib/search-params";

export const metadata: Metadata = { title: "Marketplaces" };

type Head = { readonly label: string; readonly numeric?: boolean };

function ChannelCard({ card }: Readonly<{ card: ChannelCardView }>) {
  const titleId = `channel-${card.channel}`;
  return (
    <Card aria-labelledby={titleId}>
      <CardHeader titleId={titleId} title={card.name} actions={<Badge tone="neutral">{card.level}</Badge>} />
      <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-3 p-4">
        {card.figures.map((figure) => (
          <div key={figure.label} className="flex min-w-0 flex-col gap-1">
            <Text as="dt" tone="secondary">
              {figure.label}
            </Text>
            <Text as="dd" variant="subheading" className={figure.loss === true ? "m-0 text-negative" : "m-0"}>
              <Value value={figure.value} />
            </Text>
          </div>
        ))}
      </dl>
    </Card>
  );
}

function DataTable({
  label,
  heads,
  minWidth,
  children,
}: Readonly<{ label: string; heads: readonly Head[]; minWidth: number; children: ReactNode }>) {
  return (
    <Table minWidth={minWidth} label={label}>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          {heads.map((head, at) => (
            <TableHead key={head.label} identity={at === 0} numeric={head.numeric === true}>
              {head.label}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>{children}</TableBody>
    </Table>
  );
}

function Identity({ text }: Readonly<{ text: string }>) {
  return (
    <TableCell identity>
      <span className="block truncate font-medium" title={text}>
        {text}
      </span>
    </TableCell>
  );
}

function Nothing({ title, children }: Readonly<{ title: string; children: ReactNode }>) {
  return <EmptyState title={title}>{children}</EmptyState>;
}

function ProductsTab({ rows }: Readonly<{ rows: ReturnType<typeof channelProductRows> }>) {
  if (rows.length === 0)
    return <Nothing title="No sales in this period">Products appear after the first order.</Nothing>;
  return <ChannelProductsTable label="Products by channel" rows={rows} withChannel />;
}

function AdsTab({ rows }: Readonly<{ rows: ReturnType<typeof adRows> }>) {
  if (rows.length === 0) {
    return <Nothing title="No marketplace ads in this period">Amazon and Flipkart ad campaigns appear here.</Nothing>;
  }
  return <MarketplaceAdsTable label="Marketplace ads" rows={rows} />;
}

const LISTING_HEADS: readonly Head[] = [
  { label: "Product" },
  { label: "Channel" },
  { label: "Listing ID" },
  { label: "Price", numeric: true },
  { label: "Stock", numeric: true },
  { label: "Status" },
  { label: "Issues" },
];

function ListingsTab({ rows, truncated }: Readonly<{ rows: ReturnType<typeof listingRows>; truncated: boolean }>) {
  if (rows.length === 0)
    return <Nothing title="No listings yet">Listings appear after the first Amazon or Flipkart sync.</Nothing>;
  return (
    <>
      <DataTable label="Listing health" heads={LISTING_HEADS} minWidth={1040}>
        {rows.map((row) => (
          <TableRow key={row.key}>
            <Identity text={row.title} />
            <TableCell>{row.channel}</TableCell>
            <TableCell className="font-mono text-[13px]">{row.channelId}</TableCell>
            <TableCell numeric>{row.price}</TableCell>
            <TableCell numeric>
              <Value value={row.stock} />
            </TableCell>
            <TableCell>{row.status}</TableCell>
            <TableCell>{row.issues}</TableCell>
          </TableRow>
        ))}
      </DataTable>
      {truncated ? (
        <Text as="p" variant="caption" tone="secondary" className="m-0 border-t px-4 py-3">
          First {formatCount(rows.length)} listings shown, problem listings first.
        </Text>
      ) : null}
    </>
  );
}

const IMPORT_HEADS: readonly Head[] = [
  { label: "Report" },
  { label: "Channel" },
  { label: "Period" },
  { label: "Result" },
  { label: "Rows", numeric: true },
];

function ImportsTab({ rows }: Readonly<{ rows: ReturnType<typeof importRows> }>) {
  if (rows.length === 0) return <Nothing title="No reports uploaded">Uploaded portal reports are listed here.</Nothing>;
  return (
    <DataTable label="Imports" heads={IMPORT_HEADS} minWidth={760}>
      {rows.map((row) => (
        <TableRow key={row.key}>
          <Identity text={row.report} />
          <TableCell>{row.channel}</TableCell>
          <TableCell>{row.period}</TableCell>
          <TableCell>
            <Badge tone={row.rejected ? "negative" : "positive"}>{row.result}</Badge>
          </TableCell>
          <TableCell numeric>{row.rows}</TableCell>
        </TableRow>
      ))}
    </DataTable>
  );
}

export default async function MarketplacesPage({
  params,
  searchParams,
}: Readonly<PageProps<"/c/[client]/marketplaces">>) {
  const [{ client: slug }, query] = await Promise.all([params, searchParams]);
  const client = await requireClientWith(slug, "marketplaces");
  const today = localDate(new Date(), client.timezone);
  const months = insightWindow(single(query["period"]), { today, timeZone: client.timezone });
  const scope = { clientId: client.id, timeZone: client.timezone };
  const [data, history] = await Promise.all([
    marketplacesData(database(), { ...scope, period: months.period }),
    marketplaceDataDays(database(), scope),
  ]);
  const cards = channelCards(data.mix, data.imports);
  const products = channelProductRows(data.products);
  const tabs = [
    { key: "products", label: "Products by channel", body: <ProductsTab rows={products} /> },
    { key: "ads", label: "Ads", body: <AdsTab rows={adRows(data.ads)} /> },
    {
      key: "listings",
      label: "Listing health",
      body: <ListingsTab rows={listingRows(data.listings)} truncated={data.listingsTruncated} />,
    },
    { key: "imports", label: "Imports", body: <ImportsTab rows={importRows(data.imports)} /> },
  ];
  const sample = client.id === DEMO_CLIENT_SLUG ? " · Sample data" : "";
  const filled = history.length > 0 || cards.length > 0 || data.imports.length > 0 || data.listings.length > 0;
  const upload = `/c/${client.id}/marketplaces/upload`;
  return (
    <PageFrame
      header={
        <PageHeader
          title="Marketplaces"
          crumbs={[{ label: client.name, href: `/c/${client.id}` }, { label: "Insights" }]}
          meta={filled ? `${months.label} · margin after fees and ads${sample}` : undefined}
          actions={
            filled ? (
              <>
                <PeriodFilter path={`/c/${client.id}/marketplaces`} window={months} today={today} />
                <Button asChild>
                  <Link href={upload}>Upload report</Link>
                </Button>
              </>
            ) : undefined
          }
        />
      }
    >
      {filled ? (
        <>
          <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {cards.map((card) => (
              <ChannelCard key={card.channel} card={card} />
            ))}
          </div>
          <Card aria-labelledby="marketplace-detail">
            <CardHeader titleId="marketplace-detail" title="By channel" meta={months.label} />
            <Tabs defaultValue="products" className="mt-4 flex min-w-0 flex-col">
              <TabsList aria-label="Marketplace detail" className="px-4">
                {tabs.map((tab) => (
                  <TabsTrigger key={tab.key} value={tab.key} label={tab.label} />
                ))}
              </TabsList>
              {tabs.map((tab) => (
                <TabsContent key={tab.key} value={tab.key} className="min-w-0">
                  <CardFlush className="mt-0">{tab.body}</CardFlush>
                </TabsContent>
              ))}
            </Tabs>
          </Card>
        </>
      ) : (
        <Card>
          <EmptyState
            title="No marketplace sales yet"
            action={
              <Button asChild variant="primary">
                <Link href={upload}>Upload a report</Link>
              </Button>
            }
          >
            Amazon and Flipkart fill in after their connection syncs. Blinkit, Zepto, Instamart, Myntra and Nykaa fill
            in from uploaded portal reports.
          </EmptyState>
        </Card>
      )}
    </PageFrame>
  );
}
