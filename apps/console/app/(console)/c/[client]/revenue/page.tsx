import { DEMO_CLIENT_SLUG, localDate } from "@citeladder/core";
import { revenueTruthData } from "@citeladder/db";
import {
  Absence,
  AiSummary,
  Badge,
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
import { requireClient } from "@/lib/clients";
import { database } from "@/lib/db";
import { insightWindow } from "@/lib/insights";
import { revenueView, type RevenueView } from "@/lib/revenue";

export const metadata: Metadata = { title: "Revenue truth" };

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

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
                  {row.overClaim.kind === "measured" ? (
                    <Badge tone={row.overClaim.tone}>{row.overClaim.text}</Badge>
                  ) : (
                    <Absence reason="not_measured" />
                  )}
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

function SummaryBanner({ summary }: Readonly<{ summary: NonNullable<RevenueView["summary"]> }>) {
  const link = summary.action === undefined ? {} : { action: summary.action };
  return (
    <AiSummary meta={summary.meta} {...link}>
      {summary.text}
    </AiSummary>
  );
}

function RevenueTruth({ view }: Readonly<{ view: RevenueView }>) {
  return (
    <>
      {view.summary === null ? null : <SummaryBanner summary={view.summary} />}
      <KpiRow>
        {view.kpis.map((kpi) => (
          <Stat key={kpi.label} label={kpi.label} value={<Value value={kpi.value} />} hint={kpi.hint} />
        ))}
      </KpiRow>
      <div className="grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-3">
        <ChartCard
          className="xl:col-span-2"
          title="Claimed vs matched revenue"
          meta={`By channel, ${view.chart.monthName}`}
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

export default async function RevenueTruthPage({ params, searchParams }: Readonly<PageProps<"/c/[client]/revenue">>) {
  const [{ client: slug }, query] = await Promise.all([params, searchParams]);
  const client = await requireClient(slug);
  const months = insightWindow(single(query["period"]), {
    today: localDate(new Date(), client.timezone),
    timeZone: client.timezone,
  });
  const data = await revenueTruthData(database(), {
    clientId: client.id,
    timeZone: client.timezone,
    period: months.period,
  });
  const sample = client.id === DEMO_CLIENT_SLUG ? " · Sample data" : "";
  return (
    <PageFrame
      header={
        <PageHeader
          title="Revenue truth"
          crumbs={[{ label: client.name, href: `/c/${client.id}` }, { label: "Insights" }]}
          meta={data.hasOrders ? `${months.label} · 7-day click window${sample}` : undefined}
        />
      }
    >
      {data.hasOrders ? (
        <RevenueTruth view={revenueView(data, { clientId: client.id, timeZone: client.timezone, window: months })} />
      ) : (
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
