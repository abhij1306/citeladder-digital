import type { GoalMetric } from "@citeladder/core";
import type { PlannableAction } from "@citeladder/db";
import {
  Badge,
  Card,
  CardFlush,
  CardHeader,
  EmptyState,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableRowLink,
} from "@citeladder/ui";
import type { PlanDraft, PlanRowView } from "@/lib/plan";
import { AddToPlan, PlanRowMenu } from "./plan-form";

type PlanCardProps = {
  readonly url: string;
  readonly rows: readonly PlanRowView[];
  readonly actions: readonly PlannableAction[];
  readonly draft: PlanDraft;
  readonly metrics: readonly GoalMetric[];
};

function PlanRow({ url, row, metrics }: Readonly<{ url: string; row: PlanRowView; metrics: readonly GoalMetric[] }>) {
  return (
    <TableRow>
      <TableCell identity>
        {row.href === null ? (
          <span className="block truncate" title={row.title}>
            {row.title}
          </span>
        ) : (
          <TableRowLink href={row.href}>{row.title}</TableRowLink>
        )}
      </TableCell>
      <TableCell className="whitespace-nowrap text-muted-foreground">{row.helps ?? "No single goal"}</TableCell>
      <TableCell className="whitespace-nowrap tabular-nums">
        {row.overdue ? <Badge tone="warning">{`Overdue, ${row.due}`}</Badge> : row.due}
      </TableCell>
      <TableCell className="max-w-[280px] truncate" title={row.result ?? undefined}>
        {row.result ?? <span className="text-muted-foreground">No result yet</span>}
      </TableCell>
      <TableCell>
        <Badge tone={row.status.tone}>{row.status.word}</Badge>
      </TableCell>
      <TableCell className="relative w-0 py-0">
        <PlanRowMenu url={`${url}/${row.id}`} draft={row.edit} metrics={metrics} />
      </TableCell>
    </TableRow>
  );
}

export function PlanCard({ url, rows, actions, draft, metrics }: Readonly<PlanCardProps>) {
  return (
    <Card aria-labelledby="growth-plan">
      <CardHeader
        titleId="growth-plan"
        title="Growth plan"
        meta={rows.length === 0 ? undefined : "By due date. Results of Actions are measured."}
        actions={<AddToPlan url={url} actions={actions} draft={draft} metrics={metrics} />}
      />
      {rows.length === 0 ? (
        <EmptyState title="Nothing planned">
          Add Actions from the checks, or other work such as a sale or a shoot. Actions bring their status and measured
          result with them.
        </EmptyState>
      ) : (
        <CardFlush>
          <Table minWidth={880} label="Growth plan items">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead identity>Work</TableHead>
                <TableHead>Goal it helps</TableHead>
                <TableHead>Due</TableHead>
                <TableHead>Result</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <PlanRow key={row.id} url={url} row={row} metrics={metrics} />
              ))}
            </TableBody>
          </Table>
        </CardFlush>
      )}
    </Card>
  );
}
