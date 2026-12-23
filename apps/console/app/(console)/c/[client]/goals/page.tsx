import { DEMO_CLIENT_SLUG, GOAL_METRIC_SPECS, localDate } from "@citeladder/core";
import {
  Badge,
  Button,
  Card,
  CardFlush,
  CardHeader,
  EmptyState,
  InfoHint,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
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
import { Check, ChevronDown } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { requireClient } from "@/lib/clients";
import { database } from "@/lib/db";
import { loadGoals, type GoalCardView, type GoalHistoryRow, type GoalsView } from "@/lib/goals";
import { single } from "@/lib/search-params";
import { actionsNotPlanned, planItemsFrom } from "@citeladder/db";
import { newPlanDraft, planRows } from "@/lib/plan";
import { PlanCard } from "./plan-card";
import { GoalDialog } from "./goal-form";

export const metadata: Metadata = { title: "Goals and plan" };

function GoalBar({ bar }: Readonly<{ bar: NonNullable<GoalCardView["bar"]> }>) {
  return (
    <div aria-hidden className="relative h-2 rounded-xs bg-muted">
      <div className="h-full rounded-xs bg-chart-1" style={{ width: `${bar.filled * 100}%` }} />
      {bar.expected === null ? null : (
        <div className="absolute -inset-y-1 w-0.5 bg-foreground" style={{ left: `${bar.expected * 100}%` }} />
      )}
    </div>
  );
}

function GoalCard({ goal }: Readonly<{ goal: GoalCardView }>) {
  return (
    <Card aria-labelledby={`goal-card-${goal.metric}`}>
      <div className="flex flex-col gap-3 p-4">
        <div className="flex min-h-5 min-w-0 flex-wrap items-center gap-1">
          <Text as="h2" id={`goal-card-${goal.metric}`} tone="secondary" className="min-w-0 truncate">
            {goal.label}
          </Text>
          <InfoHint label={`About ${goal.label}`}>{goal.hint}</InfoHint>
          <span className="ml-auto flex">
            {goal.verdict === null ? null : <Badge tone={goal.verdict.tone}>{goal.verdict.word}</Badge>}
          </span>
        </div>
        <p className="m-0 flex flex-wrap items-baseline gap-x-2">
          <Text variant="figure">
            <Value value={goal.actual} spelled />
          </Text>{" "}
          <Text tone="secondary" className="tabular-nums">
            {goal.target}
          </Text>
        </p>
        {goal.bar === null ? <div className="h-2 rounded-xs bg-muted" /> : <GoalBar bar={goal.bar} />}
        <Text as="p" variant="caption" tone="secondary" className="m-0 tabular-nums">
          {goal.note}
        </Text>
      </div>
    </Card>
  );
}

const ONE_ROW = 4;

function wideColumns(cards: number): string {
  return cards > ONE_ROW ? "lg:grid-cols-3" : "lg:auto-cols-fr lg:grid-flow-col lg:grid-cols-none";
}

function MonthMenu({ path, view }: Readonly<{ path: string; view: GoalsView }>) {
  return (
    <Menu>
      <MenuTrigger asChild>
        <Button>
          {view.title}
          <ChevronDown aria-hidden />
        </Button>
      </MenuTrigger>
      <MenuContent align="end">
        {view.months.map(({ month, title }) => (
          <MenuItem key={month} asChild>
            <Link href={`${path}?month=${month}`} aria-current={month === view.month ? "page" : undefined}>
              <span className="absolute left-2 inline-flex size-4 items-center justify-center">
                {month === view.month ? <Check aria-hidden /> : null}
              </span>
              {title}
            </Link>
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}

function HistoryCard({
  path,
  metrics,
  rows,
}: Readonly<{ path: string; metrics: GoalsView["metrics"]; rows: readonly GoalHistoryRow[] }>) {
  return (
    <Card aria-labelledby="goal-history">
      <CardHeader titleId="goal-history" title="Earlier months" meta="Result against its goal" />
      <CardFlush>
        <Table minWidth={240 + metrics.length * 180} label="Earlier goals">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead identity>Month</TableHead>
              {metrics.map((metric) => (
                <TableHead key={metric} numeric>
                  {GOAL_METRIC_SPECS[metric].label}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.month}>
                <TableCell identity>
                  <TableRowLink href={`${path}?month=${row.month}`}>{row.title}</TableRowLink>
                </TableCell>
                {row.cells.map((cell) => (
                  <TableCell key={cell.metric} numeric>
                    <span className="inline-flex items-center gap-2">
                      <span>
                        <Value value={cell.actual} />
                        {cell.target === null ? null : <span className="text-muted-foreground"> of {cell.target}</span>}
                      </span>
                      {cell.verdict === null ? null : <Badge tone={cell.verdict.tone}>{cell.verdict.word}</Badge>}
                    </span>
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardFlush>
    </Card>
  );
}

export default async function GoalsPage({ params, searchParams }: Readonly<PageProps<"/c/[client]/goals">>) {
  const [{ client: slug }, query] = await Promise.all([params, searchParams]);
  const client = await requireClient(slug);
  const db = database();
  const today = localDate(new Date(), client.timezone);
  const view = await loadGoals(
    db,
    { clientId: client.id, timeZone: client.timezone, businessModel: client.businessModel, today },
    single(query["month"]),
  );
  const [items, plannable] = await Promise.all([
    planItemsFrom(db, { clientId: client.id, from: `${view.month}-01` }),
    actionsNotPlanned(db, client.id),
  ]);
  const path = `/c/${client.id}/goals`;
  const sample = client.id === DEMO_CLIENT_SLUG ? " · Sample data" : "";
  const dialog = (
    <GoalDialog
      key={view.month}
      url={`/api/c/${client.id}/goals`}
      month={view.month}
      title={view.title}
      fields={view.fields}
      prefilledFrom={view.prefilledFrom}
    />
  );
  return (
    <PageFrame
      header={
        <PageHeader
          title="Goals and plan"
          crumbs={[{ label: client.name, href: `/c/${client.id}` }, { label: "Plan" }]}
          meta={`${view.meta}${sample}`}
          actions={
            <>
              <MonthMenu path={path} view={view} />
              {view.cards.length === 0 ? null : dialog}
            </>
          }
        />
      }
    >
      {view.cards.length === 0 ? (
        <Card>
          <EmptyState title={`No goals for ${view.title}`} action={dialog}>
            Set targets for the month. This page then shows whether the month is on track.
          </EmptyState>
        </Card>
      ) : (
        <div className={`grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 ${wideColumns(view.cards.length)}`}>
          {view.cards.map((goal) => (
            <GoalCard key={goal.metric} goal={goal} />
          ))}
        </div>
      )}
      {view.warnings.map((warning) => (
        <Text key={warning} as="p" role="status" tone="secondary" className="m-0">
          {warning}
        </Text>
      ))}
      <PlanCard
        url={`/api/c/${client.id}/plan`}
        rows={planRows(items, { clientId: client.id, today })}
        actions={plannable}
        draft={newPlanDraft(view.month, today)}
        metrics={view.metrics}
      />
      {view.history.length === 0 ? null : <HistoryCard path={path} metrics={view.metrics} rows={view.history} />}
    </PageFrame>
  );
}
