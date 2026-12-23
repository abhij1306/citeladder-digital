import { localDate, type MarketplaceChannel, type SalesChannel } from "@citeladder/core";
import {
  adDataThrough,
  marketplaceAds,
  revenueTruthData,
  type ChannelMix,
  type InsightQuery,
  type MarketplaceAd,
} from "@citeladder/db";
import {
  Button,
  Card,
  CardFlush,
  CardHeader,
  ChartCard,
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
  Text,
  Value,
} from "@citeladder/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { ClaimedChart } from "@/components/claimed-chart";
import { SummaryBanner } from "@/components/summary-banner";
import { requireClient } from "@/lib/clients";
import { database } from "@/lib/db";
import { adDataNote, insightWindow } from "@/lib/insights";
import { revenueView, type RevenueView } from "@/lib/revenue";
import { ChannelFilter } from "@/components/channel-filter";
import { PeriodFilter } from "@/components/period-filter";
import { MarketplaceAdsTable } from "@/components/marketplace-ads";
import { OverClaimBadge } from "@/components/over-claim-badge";
import { channelScope } from "@/lib/channel-scope";
import { adRows, adsFor, attributedKpis, channelName, channelParam, isMarketplace } from "@/lib/marketplaces";
import { single } from "@/lib/search-params";
import { screenMeta } from "@/lib/screen-meta";
import { LeadTruth } from "./lead-truth";

export const metadata: Metadata = { title: "Revenue truth" };

function UnmatchedCard({ unmatched }: Readonly<{ unmatched: RevenueView["unmatched"] }>) {
  return (
    <Card aria-labelledby="revenue-unmatched">
      <CardHeader titleId="revenue-unmatched" title="Orders with no campaign" meta={unmatched.meta} />
      {unmatched.rows.length === 0 ? (
        <EmptyState title="Every order matched">Each order this month matched a campaign by UTM or coupon.</EmptyState>
      ) : (
        <CardFlush>
          <ul className="m-0 list-none p-0">
            {unmatched.rows.map((row) => (
              <li key={row.key} className="flex h-10 min-w-0 items-center gap-3 border-t px-4">
                <span className="min-w-0 flex-1 truncate" title={row.label}>
                  {row.label}
                </span>
                <span className="text-muted-foreground tabular-nums">{row.orders}</span>
                <span className="w-16 text-right font-medium tabular-nums">{row.revenue}</span>
              </li>
            ))}
          </ul>
        </CardFlush>
      )}
    </Card>
  );
}

function ClaimsTable({ rows }: Readonly<{ rows: RevenueView["table"] }>) {
  return (
    <Card aria-labelledby="revenue-channels">
      <CardHeader titleId="revenue-channels" title="By channel" meta="Last-click on UTM or coupon" />
      <CardFlush>
        <Table minWidth={640}>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead identity>Channel</TableHead>
              <TableHead numeric>Claimed orders</TableHead>
              <TableHead numeric>Matched orders</TableHead>
              <TableHead numeric>Also claimed elsewhere</TableHead>
              <TableHead numeric>Over-claim</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.key}>
                <TableCell identity>{row.label}</TableCell>
                <TableCell numeric>
                  <Value value={row.claimed} />
                </TableCell>
                <TableCell numeric>{row.matched}</TableCell>
                <TableCell numeric>
                  <Value value={row.elsewhere} />
                </TableCell>
                <TableCell numeric>
                  <OverClaimBadge value={row.overClaim} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <Text as="p" variant="caption" tone="secondary" className="m-0 border-t px-4 py-3">
          Also claimed elsewhere is an estimate for Meta and Google: their claimed orders minus Shopify orders that
          landed from a paid ad. Over-claim compares a channel&apos;s claimed orders with its matched orders.
        </Text>
      </CardFlush>
    </Card>
  );
}

function RevenueTruth({ view }: Readonly<{ view: RevenueView }>) {
  return (
    <>
      {view.summary === null ? null : <SummaryBanner summary={view.summary} />}
      <KpiRow>
        {view.kpis.map((kpi) => (
          <Stat key={kpi.label} label={kpi.label} value={<Value value={kpi.value} spelled />} hint={kpi.hint} />
        ))}
      </KpiRow>
      <div className="grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-3">
        <ChartCard
          className="xl:col-span-2"
          title="Claimed vs matched revenue"
          meta={`By channel, ${view.chart.during}`}
          description={view.chart.description}
          legend={[
            { series: "chart-3", label: "Platform claim", value: <Value value={view.chart.claimedTotal} /> },
            { series: "chart-1", label: "Matched to Shopify", value: view.chart.matchedTotal },
          ]}
        >
          <ClaimedChart rows={view.chart.bars} />
        </ChartCard>
        <UnmatchedCard unmatched={view.unmatched} />
      </div>
      <ClaimsTable rows={view.table} />
    </>
  );
}

function MarketplaceTruth({
  channel,
  row,
  ads,
  window,
}: Readonly<{
  channel: MarketplaceChannel;
  row: ChannelMix | undefined;
  ads: readonly MarketplaceAd[];
  window: string;
}>) {
  const name = channelName(channel);
  const rows = adRows(adsFor(channel, ads));
  return (
    <>
      <KpiRow>
        {attributedKpis(row, { channel, ads, window }).map((kpi) => (
          <Stat key={kpi.label} label={kpi.label} value={<Value value={kpi.value} spelled />} hint={kpi.hint} />
        ))}
      </KpiRow>
      <Card aria-labelledby="attributed-ads">
        <CardHeader titleId="attributed-ads" title={`${name} ads`} meta="Attributed by the marketplace" />
        <CardFlush>
          {rows.length === 0 ? (
            <EmptyState title={`No ${name} ad data`}>
              Ad sales show here for channels whose ads are read: Amazon through its Ads API, Flipkart from uploaded ad
              reports.
            </EmptyState>
          ) : (
            <MarketplaceAdsTable label={`${name} ad campaigns`} rows={rows} />
          )}
        </CardFlush>
      </Card>
    </>
  );
}

function loadTruth(scope: InsightQuery, channel: SalesChannel) {
  return isMarketplace(channel)
    ? marketplaceAds(database(), scope).then((ads) => ({ kind: "marketplace" as const, channel, ads }))
    : revenueTruthData(database(), scope).then((data) => ({ kind: "shopify" as const, data }));
}

export default async function RevenueTruthPage({ params, searchParams }: Readonly<PageProps<"/c/[client]/revenue">>) {
  const [{ client: slug }, query] = await Promise.all([params, searchParams]);
  const client = await requireClient(slug);
  const period = single(query["period"]);
  if (client.businessModel === "lead_gen") return <LeadTruth client={client} period={period} />;
  const channel = channelParam(single(query["channel"]));
  const today = localDate(new Date(), client.timezone);
  const months = insightWindow(period, { today, timeZone: client.timezone });
  const scope = { clientId: client.id, timeZone: client.timezone, period: months.period };
  const [truth, menu, adsThrough] = await Promise.all([
    loadTruth(scope, channel),
    channelScope(database(), { ...scope, channel }),
    adDataThrough(database(), client.id),
  ]);
  const filled = truth.kind === "marketplace" || truth.data.hasOrders;
  const basis = truth.kind === "marketplace" ? "ad sales attributed by the marketplace" : "7-day click window";
  return (
    <PageFrame
      header={
        <PageHeader
          title="Revenue truth"
          crumbs={[{ label: client.name, href: `/c/${client.id}` }, { label: "Insights" }]}
          meta={
            filled
              ? screenMeta(
                  client.id,
                  `${months.label} · ${basis}${truth.kind === "shopify" ? adDataNote(adsThrough, months) : ""}`,
                )
              : undefined
          }
          actions={
            <>
              {filled ? (
                <PeriodFilter
                  path={`/c/${client.id}/revenue`}
                  window={months}
                  today={today}
                  query={{ channel: single(query["channel"]) }}
                />
              ) : null}
              {menu.channels.length > 1 ? (
                <ChannelFilter
                  path={`/c/${client.id}/revenue`}
                  current={channel}
                  channels={menu.channels}
                  period={period}
                />
              ) : null}
            </>
          }
        />
      }
    >
      {truth.kind === "marketplace" ? (
        <MarketplaceTruth channel={truth.channel} row={menu.row} ads={truth.ads} window={months.label} />
      ) : null}
      {truth.kind === "shopify" && truth.data.hasOrders ? (
        <RevenueTruth
          view={revenueView(truth.data, { clientId: client.id, timeZone: client.timezone, window: months })}
        />
      ) : null}
      {filled ? null : (
        <Card>
          <EmptyState
            title="No orders yet"
            action={
              <Button asChild variant="primary">
                <Link href={`/c/${client.id}/settings`}>Open Connections and agents</Link>
              </Button>
            }
          >
            Revenue truth compares Shopify orders with what each ad platform claims. It fills in after the first Shopify
            and ad account sync.
          </EmptyState>
        </Card>
      )}
    </PageFrame>
  );
}
