import { localDate } from "@citeladder/core";
import { competitorAdsBoard } from "@citeladder/db";
import { Card, CardBody, CardHeader, EmptyState, PageFrame, PageHeader, Text } from "@citeladder/ui";
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { requireClient } from "@/lib/clients";
import { competitorAdsView, type CompetitorBrief } from "@/lib/competitor-ads";
import { ANGLE_LABELS } from "@/lib/competitor-labels";
import { database } from "@/lib/db";
import { screenMeta } from "@/lib/screen-meta";
import { AdBoard } from "./ad-board";
import { AddAd } from "./add-ad";
import { CompetitorList } from "./competitor-list";

export const metadata: Metadata = { title: "Competitor ads" };

const TOP_LONG_RUNNERS = 3;

function Signal({ title, count, children }: Readonly<{ title: string; count: number; children: ReactNode }>) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex items-baseline justify-between gap-2">
        <Text as="h3" variant="subheading" className="m-0">
          {title}
        </Text>
        <Text variant="figure" className="tabular-nums">
          {count}
        </Text>
      </div>
      <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm leading-5">{children}</ul>
    </div>
  );
}

function None({ children }: Readonly<{ children: string }>) {
  return <li className="text-muted-foreground">{children}</li>;
}

function BriefSignals({ brief }: Readonly<{ brief: CompetitorBrief }>) {
  return (
    <div className="grid min-w-0 grid-cols-1 gap-6 min-[900px]:grid-cols-2 xl:grid-cols-4">
      <Signal title="Long runners" count={brief.longRunners.length}>
        {brief.longRunners.length === 0 ? <None>No running ad has passed the threshold.</None> : null}
        {brief.longRunners.slice(0, TOP_LONG_RUNNERS).map((ad) => (
          <li key={ad.id}>
            {ad.competitor}, {ad.daysRunning} days: {ad.angles.map((angle) => ANGLE_LABELS[angle]).join(", ")}
          </li>
        ))}
      </Signal>
      <Signal title="Run long by several competitors" count={brief.sharedAngles.length}>
        {brief.sharedAngles.length === 0 ? <None>No angle is shared yet.</None> : null}
        {brief.sharedAngles.map((row) => (
          <li key={row.angle}>
            {row.angle}: {row.competitors.join(", ")}
          </li>
        ))}
      </Signal>
      <Signal title="New angle or offer" count={brief.newAngles.length}>
        {brief.newAngles.length === 0 ? <None>Nothing new this week.</None> : null}
        {brief.newAngles.map((ad) => (
          <li key={ad.id}>
            {ad.competitor}: {ad.angles.map((angle) => ANGLE_LABELS[angle]).join(" and ")}
            {ad.offer === null ? "" : `, ${ad.offer}`}
          </li>
        ))}
      </Signal>
      <Signal title="Tested hard" count={brief.testedHard.length}>
        {brief.testedHard.length === 0 ? <None>No concept is being tested hard.</None> : null}
        {brief.testedHard.map((row) => (
          <li key={`${row.competitor}-${row.concept}`}>
            {row.competitor}: {row.concept}, {row.variants} variants
          </li>
        ))}
      </Signal>
    </div>
  );
}

function BriefCard({ brief, clientId }: Readonly<{ brief: CompetitorBrief; clientId: string }>) {
  return (
    <Card aria-labelledby="competitor-brief">
      <CardHeader titleId="competitor-brief" title="This week's brief" meta={brief.week} />
      <CardBody className="flex flex-col gap-6">
        {brief.thin ? (
          <Text as="p" className="m-0">
            Coverage is thin: no ad was captured or re-checked this week, so the brief says nothing about what
            competitors run now and the check raises no Action. Re-check the ads that are due or add what you see.
          </Text>
        ) : (
          <BriefSignals brief={brief} />
        )}
        <div className="flex flex-col gap-2 border-t pt-4">
          <Text as="h3" variant="subheading" className="m-0">
            Briefs for our creatives
          </Text>
          {brief.raised.length === 0 ? (
            <Text as="p" tone="secondary" className="m-0">
              None open. The competitor ads check runs on Mondays at 07:00 and raises up to 2 briefs for gaps.
            </Text>
          ) : (
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {brief.raised.map((action) => (
                <li key={action.id}>
                  <Link
                    href={`/c/${clientId}/actions/${action.id}`}
                    className="text-sm leading-5 font-medium text-foreground no-underline hover:underline focus-visible:underline"
                  >
                    {action.title}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </CardBody>
    </Card>
  );
}

export default async function CompetitorAdsPage({ params }: Readonly<PageProps<"/c/[client]/competitor-ads">>) {
  const client = await requireClient((await params).client);
  const board = await competitorAdsBoard(database(), {
    clientId: client.id,
    today: localDate(new Date(), client.timezone),
  });
  const view = competitorAdsView(board, { clientId: client.id, timeZone: client.timezone });
  const filled = view.ads.length > 0;
  const hasCompetitors = board.competitors.length > 0;
  return (
    <PageFrame
      header={
        <PageHeader
          title="Competitor ads"
          crumbs={[{ label: client.name, href: `/c/${client.id}` }, { label: "Insights" }]}
          meta={
            filled
              ? screenMeta(client.id, `${view.ads.length} ads from ${board.competitors.length} competitors`)
              : undefined
          }
          actions={
            <>
              <CompetitorList clientId={client.id} competitors={board.competitors} />
              {hasCompetitors ? <AddAd clientId={client.id} competitors={board.competitors} /> : null}
            </>
          }
        />
      }
    >
      {filled ? (
        <>
          <BriefCard brief={view.brief} clientId={client.id} />
          <AdBoard clientId={client.id} ads={view.ads} competitors={board.competitors} recheckDue={view.recheckDue} />
        </>
      ) : (
        <Card>
          <EmptyState title={hasCompetitors ? "No competitor ads yet" : "No competitors yet"}>
            {hasCompetitors
              ? "Open a brand's live ads from Competitors, then save the ones worth keeping with Add ad. Ads that keep running for weeks become this page's weekly brief."
              : "Add the brands this client competes with. Each one then links to its live ads."}
          </EmptyState>
        </Card>
      )}
    </PageFrame>
  );
}
