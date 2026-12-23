import { DEMO_CLIENT_SLUG } from "@citeladder/core";
import {
  competitorBriefs,
  creativeHistory,
  creativesData,
  draftChoices,
  listAdDrafts,
  resultKindOf,
  type AdDraftSummary,
  type CompetitorBriefAction,
} from "@citeladder/db";
import {
  Badge,
  Button,
  Card,
  CardFlush,
  CardHeader,
  cn,
  EmptyState,
  PageFrame,
  PageHeader,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableRowLink,
  Text,
  Value,
} from "@citeladder/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { SummaryBanner } from "@/components/summary-banner";
import { DRAFT_STATUS_WORDS, draftTitle } from "@/lib/ad-drafts";
import { requireClient } from "@/lib/clients";
import { worksView } from "@/lib/creative-scores";
import { creativesView, type CreativeCard } from "@/lib/creatives";
import { database } from "@/lib/db";
import { DraftBrief } from "./draft-brief";
import { RunSkillLink } from "@/components/run-skill-link";
import { NewDraft } from "./new-draft";
import { WhatWorks } from "./what-works";

export const metadata: Metadata = { title: "Creatives" };

const FULL = 100;

function Bars({ card }: Readonly<{ card: CreativeCard }>) {
  const top = Math.max(0, ...card.bars.filter((value) => value !== null));
  const tired = card.status?.word === "Tired";
  return (
    <div role="img" aria-label={card.barsLabel} className="flex h-16 items-end justify-between gap-0.5">
      {card.bars.map((value, week) => (
        <span
          key={`${card.key}-${week}`}
          className={cn("w-7 min-w-0 shrink rounded-t-xs", tired ? "bg-negative" : "bg-chart-1")}
          style={{ height: value === null || top === 0 ? 0 : `${Math.round((value / top) * FULL)}%` }}
        />
      ))}
    </div>
  );
}

function CreativeTile({ card }: Readonly<{ card: CreativeCard }>) {
  return (
    <Card aria-label={card.name} className="flex flex-col gap-3 p-4">
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex min-w-0 items-center gap-2">
          <Text as="h2" variant="heading" className="min-w-0 flex-1 truncate" title={card.name}>
            {card.name}
          </Text>
          {card.status === null ? null : <Badge tone={card.status.tone}>{card.status.word}</Badge>}
        </div>
        <Text as="p" variant="caption" tone="secondary" className="m-0">
          {card.kind}
        </Text>
      </div>
      <Bars card={card} />
      <dl className="m-0 flex flex-col">
        <div className="flex items-baseline justify-between gap-3 py-1">
          <Text as="dt" tone="secondary">
            Click rate, first and last week
          </Text>
          <dd className="m-0 font-medium tabular-nums">
            <Value value={card.ctr} />
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-3 border-t py-1">
          <Text as="dt" tone="secondary">
            Spend, 7 weeks
          </Text>
          <dd className="m-0 font-medium tabular-nums">{card.spend}</dd>
        </div>
      </dl>
      {card.note === null ? null : (
        <div className="mt-auto flex flex-col gap-1 rounded-sm bg-muted px-3 py-2">
          <span className="font-mono text-xs leading-4 font-medium text-muted-foreground">AI note</span>
          <Link
            href={card.note.href}
            prefetch={false}
            className="text-sm leading-5 text-foreground no-underline hover:underline focus-visible:underline"
          >
            {card.note.text}
          </Link>
        </div>
      )}
    </Card>
  );
}

function DraftsCard({
  drafts,
  clientId,
  timeZone,
}: Readonly<{ drafts: readonly AdDraftSummary[]; clientId: string; timeZone: string }>) {
  const when = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone });
  return (
    <Card aria-labelledby="ad-drafts">
      <CardHeader titleId="ad-drafts" title={`Ad drafts (${drafts.length})`} />
      <CardFlush>
        <Table minWidth={640} label="Ad drafts">
          <TableHeader>
            <tr>
              <TableHead identity>Brief</TableHead>
              <TableHead numeric>Ads</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Updated</TableHead>
            </tr>
          </TableHeader>
          <TableBody>
            {drafts.map((draft) => (
              <TableRow key={draft.id}>
                <TableCell identity>
                  <TableRowLink href={`/c/${clientId}/creatives/drafts/${draft.id}`}>{draftTitle(draft)}</TableRowLink>
                </TableCell>
                <TableCell numeric>{draft.items}</TableCell>
                <TableCell>
                  <Badge tone="neutral">{DRAFT_STATUS_WORDS[draft.status]}</Badge>
                </TableCell>
                <TableCell className="whitespace-nowrap">{when.format(draft.updatedAt)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardFlush>
    </Card>
  );
}

function CompetitorBriefs({
  briefs,
  clientId,
}: Readonly<{ briefs: readonly CompetitorBriefAction[]; clientId: string }>) {
  return (
    <Card aria-labelledby="competitor-briefs" className="flex flex-col gap-2 p-4">
      <Text as="h2" id="competitor-briefs" variant="heading">
        Briefs from competitor gaps
      </Text>
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {briefs.map((brief) => (
          <li key={brief.id}>
            <Link
              href={`/c/${clientId}/actions/${brief.id}`}
              className="text-sm leading-5 font-medium text-foreground no-underline hover:underline focus-visible:underline"
            >
              {brief.title}
            </Link>
          </li>
        ))}
      </ul>
      <Link
        href={`/c/${clientId}/competitor-ads`}
        className="text-sm leading-5 text-muted-foreground no-underline hover:underline focus-visible:underline"
      >
        Open Competitor ads
      </Link>
    </Card>
  );
}

export default async function CreativesPage({ params }: Readonly<PageProps<"/c/[client]/creatives">>) {
  const client = await requireClient((await params).client);
  const db = database();
  const result = resultKindOf(client.businessModel);
  const [data, briefs, drafts, choices, history] = await Promise.all([
    creativesData(db, client.id),
    competitorBriefs(db, client.id),
    listAdDrafts(db, client.id),
    draftChoices(db, client.id),
    creativeHistory(db, { clientId: client.id, timeZone: client.timezone, at: new Date(), result }),
  ]);
  const works = worksView(history, result);
  const newDraft =
    choices.campaigns.length === 0 ? null : (
      <NewDraft clientId={client.id} campaigns={choices.campaigns} products={choices.products} />
    );
  const view = creativesView(data, { clientId: client.id, timeZone: client.timezone });
  const filled = view.cards.length > 0;
  const sample = client.id === DEMO_CLIENT_SLUG ? " · Sample data" : "";
  const draftsCard =
    drafts.length === 0 ? null : <DraftsCard drafts={drafts} clientId={client.id} timeZone={client.timezone} />;
  return (
    <PageFrame
      header={
        <PageHeader
          title="Creatives"
          crumbs={[{ label: client.name, href: `/c/${client.id}` }, { label: "Insights" }]}
          meta={filled ? `${view.meta}${sample}` : undefined}
          actions={
            <>
              <RunSkillLink clientId={client.id} />
              {newDraft}
              {filled ? <DraftBrief clientId={client.id} /> : null}
            </>
          }
        />
      }
    >
      {briefs.length === 0 ? null : <CompetitorBriefs briefs={briefs} clientId={client.id} />}
      {filled ? (
        <>
          {view.summary === null ? null : <SummaryBanner summary={view.summary} />}
          {works === null ? null : <WhatWorks view={works} />}
          <div className="grid min-w-0 grid-cols-1 gap-4 min-[900px]:grid-cols-2 xl:grid-cols-3">
            {view.cards.map((card) => (
              <CreativeTile key={card.key} card={card} />
            ))}
          </div>
          {draftsCard}
        </>
      ) : (
        <>
          <Card>
            <EmptyState
              title={data.hasCreatives ? "No creative ran in the last 7 weeks" : "No creatives yet"}
              action={
                <Button asChild variant="primary">
                  <Link href={`/c/${client.id}/settings`}>Open Connections and agents</Link>
                </Button>
              }
            >
              Creative health compares each ad creative&apos;s weekly click rate. Cards fill in after the Meta or Google
              Ads sync brings ad results.
            </EmptyState>
          </Card>
          {works === null ? null : <WhatWorks view={works} />}
          {draftsCard}
        </>
      )}
    </PageFrame>
  );
}
