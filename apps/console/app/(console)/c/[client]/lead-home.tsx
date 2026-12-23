import { newCampaignUrl } from "@citeladder/adapters/listmonk";
import { localDate } from "@citeladder/core";
import { adDataThrough, leadHome, type SwitcherClient } from "@citeladder/db";
import { Button, Card, CardFlush, CardHeader, KpiRow, PageFrame, PageHeader, Stat, Text, Value } from "@citeladder/ui";
import Link from "next/link";
import { LeadFigureTable } from "@/components/lead-figures";
import { NoLeadsYet } from "@/components/no-leads-yet";
import { PeriodFilter } from "@/components/period-filter";
import { RunSkillLink } from "@/components/run-skill-link";
import { database } from "@/lib/db";
import { engineLinks } from "@/lib/engine-links";
import { comparedPeriod, insightWindow } from "@/lib/insights";
import { leadHomeView } from "@/lib/leads";
import { screenMeta } from "@/lib/screen-meta";
import { NewCampaignMenu } from "./campaigns/campaign-actions";
import { ReviewCard, RunningCard } from "./home-cards";
import { RemainingSteps } from "./setup-steps";

type LeadHomeProps = Readonly<{ client: SwitcherClient; period: string | undefined }>;

export async function LeadHome({ client, period }: LeadHomeProps) {
  const today = localDate(new Date(), client.timezone);
  const window = insightWindow(period, { today, timeZone: client.timezone });
  const [data, adsThrough] = await Promise.all([
    leadHome(database(), {
      clientId: client.id,
      timeZone: client.timezone,
      period: window.period,
      previous: window.previous,
    }),
    adDataThrough(database(), client.id),
  ]);
  const links = engineLinks(process.env);
  const view = leadHomeView(data, window);
  return (
    <PageFrame
      header={
        <PageHeader
          title="Home"
          crumbs={[{ label: client.name }]}
          meta={screenMeta(client, data.hasLeads ? comparedPeriod(window, adsThrough) : undefined)}
          actions={
            <>
              {data.hasLeads ? <PeriodFilter path={`/c/${client.id}`} window={window} today={today} /> : null}
              <RunSkillLink clientId={client.id} />
              <Button asChild>
                <Link href={`/c/${client.id}/reports`}>Reports</Link>
              </Button>
              <NewCampaignMenu
                links={{ email: links.listmonk === null ? null : newCampaignUrl(links.listmonk), social: links.postiz }}
              />
            </>
          }
        />
      }
    >
      <RemainingSteps clientId={client.id} model={client.businessModel} timeZone={client.timezone} />
      {data.hasLeads ? (
        <>
          <KpiRow>
            {view.kpis.map((kpi) => (
              <Stat
                key={kpi.label}
                label={kpi.label}
                value={<Value value={kpi.value} spelled />}
                hint={kpi.hint}
                {...(kpi.change === undefined ? {} : { change: kpi.change })}
              />
            ))}
          </KpiRow>
          <div className="grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-3">
            <ReviewCard clientId={client.id} review={view.review} />
            <RunningCard rows={view.running} result="Leads" meta={`Live, leads ${window.during}`} />
          </div>
          <Card aria-labelledby="home-channels">
            <CardHeader
              titleId="home-channels"
              title="By channel"
              meta={`${window.name} · by the day each lead came in`}
            />
            <CardFlush>
              <LeadFigureTable label="Lead figures by channel" identity="Channel" rows={view.channels} />
              <Text as="p" variant="caption" tone="secondary" className="m-0 border-t px-4 py-3">
                {view.valueNote}
              </Text>
            </CardFlush>
          </Card>
        </>
      ) : (
        <>
          <NoLeadsYet clientId={client.id}>
            Leads, spend and what each customer cost appear here after the first import from the client&apos;s CRM.
          </NoLeadsYet>
          {view.review.open === 0 ? null : <ReviewCard clientId={client.id} review={view.review} />}
        </>
      )}
    </PageFrame>
  );
}
