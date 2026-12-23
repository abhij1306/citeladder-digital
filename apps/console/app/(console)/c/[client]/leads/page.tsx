import { LIMITS, localDate } from "@citeladder/core";
import { adDataThrough, leadBoard } from "@citeladder/db";
import {
  Button,
  Card,
  CardFlush,
  CardHeader,
  EmptyState,
  KpiRow,
  PageFrame,
  PageHeader,
  Stat,
  Text,
  Value,
} from "@citeladder/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { CountList } from "@/components/count-list";
import { LeadFigureTable } from "@/components/lead-figures";
import { NoLeadsYet } from "@/components/no-leads-yet";
import { PeriodFilter } from "@/components/period-filter";
import { UnmatchedLeads } from "@/components/unmatched-leads";
import { requireClientWith } from "@/lib/clients";
import { database } from "@/lib/db";
import { adDataNote, insightWindow } from "@/lib/insights";
import { leadsView, type LeadsView } from "@/lib/leads";
import { screenMeta } from "@/lib/screen-meta";
import { single } from "@/lib/search-params";

export const metadata: Metadata = { title: "Leads" };

function Leads({ view }: Readonly<{ view: LeadsView }>) {
  const capped = view.campaigns.length === LIMITS.leadBoardRows ? `First ${LIMITS.leadBoardRows} by spend` : undefined;
  return (
    <>
      <KpiRow>
        {view.kpis.map((kpi) => (
          <Stat key={kpi.label} label={kpi.label} value={<Value value={kpi.value} spelled />} hint={kpi.hint} />
        ))}
      </KpiRow>
      <div className="grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-2">
        <Card aria-labelledby="lead-stages">
          <CardHeader titleId="lead-stages" title="By stage" meta="Where these leads stand now" />
          <CountList rows={view.stages.map((row) => ({ key: row.stage, label: row.label, count: row.leads }))} />
        </Card>
        <UnmatchedLeads unmatched={view.unmatched} />
      </div>
      <Card aria-labelledby="lead-channels">
        <CardHeader
          titleId="lead-channels"
          title="By channel"
          meta="Matched by campaign ID, UTM, campaign name or source"
        />
        <CardFlush>
          <LeadFigureTable label="Lead figures by channel" identity="Channel" rows={view.channels} />
          <Text as="p" variant="caption" tone="secondary" className="m-0 border-t px-4 py-3">
            Claimed leads are what each platform reports. Google counts every conversion action the account uses, which
            may include more than leads. {view.valueNote}
          </Text>
        </CardFlush>
      </Card>
      <Card aria-labelledby="lead-campaigns">
        <CardHeader titleId="lead-campaigns" title="By campaign" meta={capped} />
        {view.campaigns.length === 0 ? (
          <EmptyState title="No campaign activity">No campaign spent or brought a lead in these dates.</EmptyState>
        ) : (
          <CardFlush>
            <LeadFigureTable label="Lead figures by campaign" identity="Campaign" rows={view.campaigns} />
          </CardFlush>
        )}
      </Card>
    </>
  );
}

export default async function LeadsPage({ params, searchParams }: Readonly<PageProps<"/c/[client]/leads">>) {
  const [{ client: slug }, query] = await Promise.all([params, searchParams]);
  const client = await requireClientWith(slug, "leads");
  const today = localDate(new Date(), client.timezone);
  const window = insightWindow(single(query["period"]), { today, timeZone: client.timezone });
  const [board, adsThrough] = await Promise.all([
    leadBoard(database(), { clientId: client.id, timeZone: client.timezone, period: window.period }),
    adDataThrough(database(), client.id),
  ]);
  const importLink = `/c/${client.id}/leads/import`;
  return (
    <PageFrame
      header={
        <PageHeader
          title="Leads"
          crumbs={[{ label: client.name, href: `/c/${client.id}` }, { label: "Insights" }]}
          meta={screenMeta(
            client.id,
            board.hasLeads
              ? `${window.label} · by the day each lead came in${adDataNote(adsThrough, window)}`
              : undefined,
          )}
          actions={
            board.hasLeads ? (
              <>
                <PeriodFilter path={`/c/${client.id}/leads`} window={window} today={today} />
                <Button asChild variant="primary">
                  <Link href={importLink}>Import leads</Link>
                </Button>
              </>
            ) : undefined
          }
        />
      }
    >
      {board.hasLeads ? (
        <Leads view={leadsView(board, window)} />
      ) : (
        <NoLeadsYet clientId={client.id}>
          Leads, their stages and what each one cost appear here after the first import from the client&apos;s CRM.
        </NoLeadsYet>
      )}
    </PageFrame>
  );
}
