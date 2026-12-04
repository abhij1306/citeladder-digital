import { newCampaignUrl } from "@citeladder/adapters/listmonk";
import { addDays, createLogger, DEMO_CLIENT_SLUG, LIMITS, localDate } from "@citeladder/core";
import { campaignBoard } from "@citeladder/db";
import { Button, Card, EmptyState, PageFrame, PageHeader } from "@citeladder/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { engineLinks } from "@/lib/campaign-writes";
import { boardView, monthWindow, weekWindow } from "@/lib/campaigns";
import { requireClient } from "@/lib/clients";
import { database } from "@/lib/db";
import { CampaignBoard } from "./campaign-board";
import { NewCampaignMenu } from "./campaign-actions";
import { RunSkillLink } from "@/components/run-skill-link";

export const metadata: Metadata = { title: "Campaigns" };

const logger = createLogger("console:campaigns");

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function CampaignsPage({ params, searchParams }: Readonly<PageProps<"/c/[client]/campaigns">>) {
  const [{ client: slug }, query] = await Promise.all([params, searchParams]);
  const client = await requireClient(slug);
  const scope = { today: localDate(new Date(), client.timezone), timeZone: client.timezone };
  const week = weekWindow(single(query["week"]), scope);
  const month = monthWindow(single(query["month"]), scope);
  const links = engineLinks(process.env, { fetch, logger });
  const board = await campaignBoard(database(), {
    clientId: client.id,
    timeZone: client.timezone,
    period: month.range,
    week: week.range,
  });
  const view = boardView(board, { week: week.range, timeZone: client.timezone, links });
  const weekHref = (from: string) => `?${new URLSearchParams({ week: from, month: month.range.from.slice(0, 7) })}`;
  const empty = !board.hasHistory;
  return (
    <PageFrame
      header={
        <PageHeader
          title="Campaigns"
          crumbs={[{ label: client.name }]}
          meta={client.id === DEMO_CLIENT_SLUG ? "Sample data" : undefined}
          actions={
            <>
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
