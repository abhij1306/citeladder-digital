import { localDate } from "@citeladder/core";
import { adDataThrough, leadTruth, type SwitcherClient } from "@citeladder/db";
import {
  Card,
  CardFlush,
  CardHeader,
  ChartCard,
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
import { ClaimedChart } from "@/components/claimed-chart";
import { NoLeadsYet } from "@/components/no-leads-yet";
import { OverClaimBadge } from "@/components/over-claim-badge";
import { PeriodFilter } from "@/components/period-filter";
import { UnmatchedLeads } from "@/components/unmatched-leads";
import { database } from "@/lib/db";
import { adDataNote, insightWindow } from "@/lib/insights";
import { leadTruthView, type LeadTruthView } from "@/lib/leads";
import { screenMeta } from "@/lib/screen-meta";

function ClaimsTable({ view }: Readonly<{ view: LeadTruthView }>) {
  return (
    <Card aria-labelledby="revenue-channels">
      <CardHeader
        titleId="revenue-channels"
        title="By channel"
        meta="Matched by campaign ID, UTM, campaign name or source"
      />
      <CardFlush>
        <Table minWidth={720} label="Claimed and recorded leads by channel">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead identity>Channel</TableHead>
              <TableHead numeric>Claimed leads</TableHead>
              <TableHead numeric>Recorded leads</TableHead>
              <TableHead numeric>Over-claim</TableHead>
              <TableHead numeric>Customers</TableHead>
              <TableHead numeric>Revenue</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {view.table.map(({ key, label, figures, overClaim }) => (
              <TableRow key={key}>
                <TableCell identity>{label}</TableCell>
                <TableCell numeric>
                  <Value value={figures.claimed} />
                </TableCell>
                <TableCell numeric>{figures.leads}</TableCell>
                <TableCell numeric>
                  {overClaim.kind === "absent" ? (
                    <Value value={figures.claimed} />
                  ) : (
                    <OverClaimBadge value={overClaim} />
                  )}
                </TableCell>
                <TableCell numeric>{figures.customers}</TableCell>
                <TableCell numeric>
                  <Value value={figures.revenue} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <Text as="p" variant="caption" tone="secondary" className="m-0 border-t px-4 py-3">
          Over-claim compares the leads a platform reports with the client&apos;s own records. Google counts every
          conversion action the account uses, which may include more than leads. {view.valueNote}
        </Text>
      </CardFlush>
    </Card>
  );
}

type LeadTruthProps = Readonly<{ client: SwitcherClient; period: string | undefined }>;

export async function LeadTruth({ client, period }: LeadTruthProps) {
  const today = localDate(new Date(), client.timezone);
  const window = insightWindow(period, { today, timeZone: client.timezone });
  const [data, adsThrough] = await Promise.all([
    leadTruth(database(), { clientId: client.id, timeZone: client.timezone, period: window.period }),
    adDataThrough(database(), client.id),
  ]);
  const view = leadTruthView(data, window);
  return (
    <PageFrame
      header={
        <PageHeader
          title="Revenue truth"
          crumbs={[{ label: client.name, href: `/c/${client.id}` }, { label: "Insights" }]}
          meta={screenMeta(
            client,
            data.hasLeads
              ? `${window.label} · by the day each lead came in${adDataNote(adsThrough, window)}`
              : undefined,
          )}
          actions={
            data.hasLeads ? <PeriodFilter path={`/c/${client.id}/revenue`} window={window} today={today} /> : undefined
          }
        />
      }
    >
      {data.hasLeads ? (
        <>
          <KpiRow>
            {view.kpis.map((kpi) => (
              <Stat key={kpi.label} label={kpi.label} value={<Value value={kpi.value} spelled />} hint={kpi.hint} />
            ))}
          </KpiRow>
          <div className="grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-3">
            <ChartCard
              className="xl:col-span-2"
              title="Claimed vs recorded leads"
              meta={`By channel, ${window.during}`}
              description={view.chart.description}
              legend={[
                { series: "chart-3", label: "Platform claim", value: <Value value={view.chart.claimedTotal} /> },
                { series: "chart-1", label: "In the client's records", value: view.chart.matchedTotal },
              ]}
            >
              <ClaimedChart rows={view.chart.bars} unit="leads" />
            </ChartCard>
            <UnmatchedLeads unmatched={view.unmatched} />
          </div>
          <ClaimsTable view={view} />
        </>
      ) : (
        <NoLeadsYet clientId={client.id}>
          Revenue truth compares the leads each ad platform claims with the client&apos;s own records. It fills in after
          the first import from their CRM.
        </NoLeadsYet>
      )}
    </PageFrame>
  );
}
