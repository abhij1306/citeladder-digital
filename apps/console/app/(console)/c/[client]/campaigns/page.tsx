import { newCampaignUrl } from "@citeladder/adapters/listmonk";
import { addDays, LIMITS, localDate } from "@citeladder/core";
import { campaignBoard, leadOutcomes } from "@citeladder/db";
import { Button, Card, EmptyState, PageFrame, PageHeader } from "@citeladder/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { engineLinks } from "@/lib/engine-links";
import { boardView, leadResults, weekWindow } from "@/lib/campaigns";
import { requireClient } from "@/lib/clients";
import { insightWindow } from "@/lib/insights";
import { database } from "@/lib/db";
import { single } from "@/lib/search-params";
import { screenMeta } from "@/lib/screen-meta";
import { CampaignBoard } from "./campaign-board";
import { NewCampaignMenu } from "./campaign-actions";
import { PeriodFilter } from "@/components/period-filter";
import { RunSkillLink } from "@/components/run-skill-link";

export const metadata: Metadata = { title: "Campaigns" };

export default async function CampaignsPage({ params, searchParams }: Readonly<PageProps<"/c/[client]/campaigns">>) {
  const [{ client: slug }, query] = await Promise.all([params, searchParams]);
  const client = await requireClient(slug);
  const scope = { today: localDate(new Date(), client.timezone), timeZone: client.timezone };
  const week = weekWindow(single(query["week"]), scope);
  const month = insightWindow(single(query["period"]), scope);
  const links = engineLinks(process.env);
  const figures = { clientId: client.id, timeZone: client.timezone, period: month.period };
  const board = await campaignBoard(database(), { ...figures, week: week.range });
  const outcomes =
    client.businessModel === "lead_gen"
      ? await leadOutcomes(database(), { ...figures, campaignIds: board.campaigns.map((row) => row.campaignId) })
      : null;
  const view = boardView(board, {
    week: week.range,
    timeZone: client.timezone,
    links,
    ...(outcomes === null ? {} : { results: leadResults(outcomes) }),
  });
  const weekHref = (from: string) => `?${new URLSearchParams({ week: from, period: month.param })}`;
  const empty = !board.hasHistory;
  return (
    <PageFrame
      header={
        <PageHeader
          title="Campaigns"
          crumbs={[{ label: client.name, href: `/c/${client.id}` }, { label: "Run" }]}
          meta={screenMeta(client.id)}
          actions={
            <>
              {empty ? null : (
                <PeriodFilter
                  path={`/c/${client.id}/campaigns`}
                  window={month}
                  today={scope.today}
                  query={{ week: single(query["week"]) }}
                />
              )}
              <RunSkillLink clientId={client.id} />
              <NewCampaignMenu
                links={{ email: links.listmonk === null ? null : newCampaignUrl(links.listmonk), social: links.postiz }}
              />
            </>
          }
        />
      }
    >
      {empty ? (
        <Card>
          <EmptyState
            title="No campaigns yet"
            action={
              <Button asChild>
                <Link href={`/c/${client.id}/settings`}>Open Connections and agents</Link>
              </Button>
            }
          >
            Ads, email, WhatsApp and social campaigns appear here after their first sync. Connect the engines for this
            client to start.
          </EmptyState>
        </Card>
      ) : (
        <CampaignBoard
          clientId={client.id}
          timeZone={client.timezone}
          view={view}
          periodLabel={month.label}
          week={{
            title: week.range.from === weekWindow(undefined, scope).range.from ? "This week" : "Week",
            label: week.label,
            previous: weekHref(addDays(week.range.from, -7)),
            next:
              addDays(week.range.from, 7) > addDays(scope.today, LIMITS.socialHorizonDays)
                ? null
                : weekHref(addDays(week.range.from, 7)),
          }}
        />
      )}
    </PageFrame>
  );
}
