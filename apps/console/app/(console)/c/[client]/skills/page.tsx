import { capReason, formatInr, LIMITS } from "@citeladder/core";
import { skillBoard, skillChoices, skillRunHistory, type SkillCard, type SkillRunSummary } from "@citeladder/db";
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
  TableRowLink,
  Text,
} from "@citeladder/ui";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { z } from "zod";
import { requireClient } from "@/lib/clients";
import { database } from "@/lib/db";
import { reportPath } from "@/lib/skill-run";
import { shortDateTime } from "@/lib/settings";
import { choiceNames, inputsSummary, inrPerUsd, SKILL_STATUS_LOOK, agentCost, type ChoiceNames } from "@/lib/skills";
import { screenMeta } from "@/lib/screen-meta";
import { RunSkill } from "./run-skill";

export const metadata: Metadata = { title: "Skills" };

const CAP_REASON_ID = "skill-cap-reason";
const pageSchema = z.coerce.number().int().min(1).max(LIMITS.skillRunPagesMax).catch(1);

type Scope = { readonly clientId: string; readonly timeZone: string; readonly rate: number; readonly now: Date };

function LastRun({ card, scope }: Readonly<{ card: SkillCard; scope: Scope }>) {
  const run = card.lastRun;
  if (run === null) {
    return (
      <Text tone="secondary" className="min-w-0">
        Never run for this client
      </Text>
    );
  }
  const look = SKILL_STATUS_LOOK[run.status];
  return (
    <div className="flex min-w-0 items-center gap-2">
      <Link
        href={reportPath(scope.clientId, run.id)}
        className="min-w-0 truncate text-sm leading-5 text-foreground no-underline hover:underline focus-visible:underline"
      >
        Last run {shortDateTime(run.startedAt, scope.timeZone, scope.now)}
      </Link>
      <Badge tone={look.tone}>{look.word}</Badge>
    </div>
  );
}

function SkillTile({ card, scope, run }: Readonly<{ card: SkillCard; scope: Scope; run: ReactNode }>) {
  const headingId = `skill-${card.skillKey}`;
  return (
    <Card aria-labelledby={headingId} className="flex flex-col gap-3 p-4">
      <div className="flex min-w-0 flex-col gap-1">
        <Text as="h2" id={headingId} variant="heading" className="min-w-0 truncate">
          {card.title}
        </Text>
        <Text as="p" tone="secondary" className="m-0 [text-wrap:pretty]">
          {card.description}
        </Text>
      </div>
      <div className="mt-auto flex min-w-0 items-center justify-between gap-3 border-t pt-3">
        <LastRun card={card} scope={scope} />
        {run}
      </div>
    </Card>
  );
}

function HistoryRow({
  run,
  scope,
  titles,
  inputs,
}: Readonly<{ run: SkillRunSummary; scope: Scope; titles: ReadonlyMap<string, string>; inputs: string }>) {
  const look = SKILL_STATUS_LOOK[run.status];
  return (
    <TableRow>
      <TableCell className="min-w-40">
        <TableRowLink href={reportPath(scope.clientId, run.id)}>
          {titles.get(run.skillKey) ?? run.skillKey}
        </TableRowLink>
      </TableCell>
      <TableCell identity className="text-muted-foreground">
        <span className="block truncate" title={inputs}>
          {inputs}
        </span>
      </TableCell>
      <TableCell className="whitespace-nowrap">{run.startedBy}</TableCell>
      <TableCell numeric>{shortDateTime(run.startedAt, scope.timeZone, scope.now)}</TableCell>
      <TableCell>
        <Badge tone={look.tone}>{look.word}</Badge>
      </TableCell>
      <TableCell numeric>{agentCost(run.costUsdMicros, scope.rate)}</TableCell>
    </TableRow>
  );
}

function Pager({ clientId, page, hasMore }: Readonly<{ clientId: string; page: number; hasMore: boolean }>) {
  if (page === 1 && !hasMore) return null;
  const to = (target: number) => `/c/${clientId}/skills?page=${target}`;
  return (
    <nav aria-label="Run history pages" className="flex items-center justify-end gap-2 px-4 py-3">
      {page > 1 ? (
        <Button asChild>
          <Link href={to(page - 1)}>Newer runs</Link>
        </Button>
      ) : null}
      {hasMore && page < LIMITS.skillRunPagesMax ? (
        <Button asChild>
          <Link href={to(page + 1)}>Older runs</Link>
        </Button>
      ) : null}
    </nav>
  );
}

function History({
  runs,
  scope,
  board,
  names,
  paging,
}: Readonly<{
  runs: readonly SkillRunSummary[];
  scope: Scope;
  board: readonly SkillCard[];
  names: ChoiceNames;
  paging: { page: number; hasMore: boolean };
}>) {
  const titles = new Map(board.map((card) => [card.skillKey, card.title]));
  const schemas = new Map(board.map((card) => [card.skillKey, card.inputs]));
  return (
    <Card aria-labelledby="skill-history">
      <CardHeader titleId="skill-history" title="Run history" meta={`Times in ${scope.timeZone}`} />
      {runs.length === 0 ? (
        <EmptyState
          title={paging.page === 1 ? "No runs yet" : "No runs on this page"}
          action={<Pager clientId={scope.clientId} page={paging.page} hasMore={false} />}
        >
          {paging.page === 1
            ? "Pick a skill above and click Run. Each report is kept here with who ran it, when and what it cost."
            : "Go back to the newer runs."}
        </EmptyState>
      ) : (
        <CardFlush>
          <Table minWidth={880} label="Run history table">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Skill</TableHead>
                <TableHead identity>Inputs</TableHead>
                <TableHead>Run by</TableHead>
                <TableHead numeric>Started</TableHead>
                <TableHead>Status</TableHead>
                <TableHead numeric>Cost</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {runs.map((run) => {
                const schema = schemas.get(run.skillKey);
                const inputs = schema === undefined ? "" : inputsSummary(schema, run.inputs, names);
                return <HistoryRow key={run.id} run={run} scope={scope} titles={titles} inputs={inputs} />;
              })}
            </TableBody>
          </Table>
          <Pager clientId={scope.clientId} page={paging.page} hasMore={paging.hasMore} />
        </CardFlush>
      )}
    </Card>
  );
}

export default async function SkillsPage({ params, searchParams }: Readonly<PageProps<"/c/[client]/skills">>) {
  const [{ client: slug }, query] = await Promise.all([params, searchParams]);
  const client = await requireClient(slug);
  const page = pageSchema.parse(Array.isArray(query["page"]) ? query["page"][0] : query["page"]);
  const db = database();
  const now = new Date();
  const rate = inrPerUsd();
  const [board, history, choices] = await Promise.all([
    skillBoard(db, { clientId: client.id, timeZone: client.timezone, now, inrPerUsd: rate }),
    skillRunHistory(db, { clientId: client.id, page }),
    skillChoices(db, client.id),
  ]);
  const scope: Scope = { clientId: client.id, timeZone: client.timezone, rate, now };
  const names = choiceNames(choices);
  const blocked = board.blocked ? capReason(board.cap) : undefined;
  const installed = board.skills.filter((card) => card.enabled);
  return (
    <PageFrame
      header={
        <PageHeader
          title="Skills"
          crumbs={[{ label: client.name, href: `/c/${client.id}` }, { label: "Plan" }]}
          meta={screenMeta(
            client.id,
            `Spent today ${formatInr(board.cap.spentPaise)} of the ${formatInr(board.cap.capPaise)} daily cap`,
          )}
        />
      }
    >
      {blocked === undefined ? null : (
        <Card role="note" aria-label="Daily skill cap" className="flex items-baseline gap-2 px-4 py-3">
          <span aria-hidden className="size-2 shrink-0 translate-y-[-1px] rounded-full bg-warning" />
          <Text as="p" id={CAP_REASON_ID} className="m-0 min-w-0">
            {blocked}
          </Text>
        </Card>
      )}
      {installed.length === 0 ? (
        <Card>
          <EmptyState title="No skills installed">
            Skills are folders in packages/agents/skills. The worker installs them when it starts.
          </EmptyState>
        </Card>
      ) : (
        <div className="grid min-w-0 grid-cols-1 gap-4 min-[900px]:grid-cols-2 xl:grid-cols-3">
          {installed.map((card) => (
            <SkillTile
              key={card.skillKey}
              card={card}
              scope={scope}
              run={
                <RunSkill
                  clientId={client.id}
                  skill={{ key: card.skillKey, title: card.title, description: card.description, inputs: card.inputs }}
                  choices={choices}
                  blockedBy={blocked === undefined ? undefined : CAP_REASON_ID}
                />
              }
            />
          ))}
        </div>
      )}
      <History
        runs={history.runs}
        scope={scope}
        board={board.skills}
        names={names}
        paging={{ page, hasMore: history.hasMore }}
      />
    </PageFrame>
  );
}
