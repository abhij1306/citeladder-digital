import { localDate } from "@citeladder/core";
import { flowBoard } from "@citeladder/db";
import {
  Absence,
  Badge,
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
} from "@citeladder/ui";
import type { Metadata } from "next";
import { monthWindow } from "@/lib/campaigns";
import { requireClient } from "@/lib/clients";
import { database } from "@/lib/db";
import { entered, flowPath, flowSteps } from "@/lib/flows";

export const metadata: Metadata = { title: "Flows" };

export default async function FlowsPage({ params }: Readonly<PageProps<"/c/[client]/flows">>) {
  const client = await requireClient((await params).client);
  const window = monthWindow(undefined, { today: localDate(new Date(), client.timezone), timeZone: client.timezone });
  const board = await flowBoard(database(), { clientId: client.id, range: window.range });
  return (
    <PageFrame header={<PageHeader title="Flows" crumbs={[{ label: client.name }]} meta={window.label} />}>
      <Card aria-labelledby="flows-title">
        <CardHeader titleId="flows-title" title="All flows" meta="Built in n8n from Console templates" />
        {board.flows.length === 0 ? (
          <EmptyState title="No flows yet">
            Flows appear here after n8n syncs. Create one from a template in n8n, or approve a create flow Action.
          </EmptyState>
        ) : (
          <CardFlush>
            <Table minWidth={560}>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead identity>Flow</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead numeric>Entered</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {board.flows.map((flow) => {
                  const count = entered(flowSteps(flow, board.steps));
                  return (
                    <TableRow key={flow.flowRef}>
                      <TableCell identity>
                        <TableRowLink href={flowPath(client.id, flow.flowRef)}>{flow.name}</TableRowLink>
                      </TableCell>
                      <TableCell>
                        {flow.active ? <Badge tone="positive">Live</Badge> : <Badge tone="neutral">Paused</Badge>}
                      </TableCell>
                      <TableCell numeric>
                        {count === null ? <Absence reason="not_measured" /> : count.toLocaleString("en-IN")}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardFlush>
        )}
      </Card>
    </PageFrame>
  );
}
