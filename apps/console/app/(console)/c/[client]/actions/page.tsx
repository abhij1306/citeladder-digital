import { DEMO_CLIENT_SLUG } from "@citeladder/core";
import { actionBoard } from "@citeladder/db";
import {
  Badge,
  Button,
  Card,
  CardFlush,
  CardHeader,
  EmptyState,
  KpiRow,
  PageFrame,
  PageHeader,
  Stat,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableRowLink,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Value,
} from "@citeladder/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { boardView, tabFrom, type TabView } from "@/lib/actions";
import { requireClient } from "@/lib/clients";
import { database } from "@/lib/db";
import { RunChecks } from "./run-checks";

export const metadata: Metadata = { title: "Actions" };

const TAB_META: Readonly<Record<TabView["key"], string>> = {
  review: "Ranked by estimated monthly impact",
  measuring: "Approved Actions being applied or measured",
  verified: "Measured gain after approval",
  declined: "Reasons go back to the checks",
  ended: "Measured without a gain, or stopped",
};

const TAB_EMPTY: Readonly<Record<TabView["key"], string>> = {
  review: "Nothing to review. New Actions appear here after the next check run.",
  measuring: "No approved Actions. Approve one from To review to start it.",
  verified: "No Action has been verified yet. Approved Actions are measured after their window.",
  declined: "No declined Actions.",
  ended: "No Actions ended without a gain.",
};

function ActionTable({ clientId, tab }: Readonly<{ clientId: string; tab: TabView }>) {
  const showStatus = tab.key !== "review" && tab.key !== "declined";
  return (
    <Card aria-labelledby={`actions-${tab.key}`}>
      <CardHeader
        titleId={`actions-${tab.key}`}
        title={tab.label}
        meta={
          tab.rows.length < tab.count
            ? `${TAB_META[tab.key]} · first ${tab.rows.length.toLocaleString("en-IN")} of ${tab.count.toLocaleString("en-IN")}`
            : TAB_META[tab.key]
        }
      />
      {tab.count === 0 ? (
        <EmptyState title={`No Actions in ${tab.label}`}>{TAB_EMPTY[tab.key]}</EmptyState>
      ) : (
        <CardFlush>
          <Table minWidth={880} label={`${tab.label} table`}>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead identity>Action</TableHead>
                <TableHead>Check</TableHead>
                <TableHead>{showStatus ? "Status" : "Priority"}</TableHead>
                <TableHead numeric>Est. impact / month</TableHead>
                <TableHead>Evidence</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {tab.rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell identity>
                    <TableRowLink href={`/c/${clientId}/actions/${row.id}`}>{row.title}</TableRowLink>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-muted-foreground">{row.check}</TableCell>
                  <TableCell>
                    <Badge tone={showStatus ? row.status.tone : row.priority.tone}>
                      {showStatus ? row.status.word : row.priority.word}
                    </Badge>
                  </TableCell>
                  <TableCell numeric className="font-medium">
                    <Value value={row.impact} />
                  </TableCell>
                  <TableCell className="max-w-64 text-muted-foreground">
                    <span className="block truncate" title={row.evidence}>
                      {row.evidence}
                    </span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardFlush>
      )}
    </Card>
  );
}

export default async function ActionsPage({ params, searchParams }: Readonly<PageProps<"/c/[client]/actions">>) {
  const [{ client: slug }, query] = await Promise.all([params, searchParams]);
  const client = await requireClient(slug);
  const view = boardView(await actionBoard(database(), { clientId: client.id, now: new Date() }), client.timezone);
  const sample = client.id === DEMO_CLIENT_SLUG && view.meta !== undefined ? " · Sample data" : "";
  const requested = tabFrom(Array.isArray(query["tab"]) ? query["tab"][0] : query["tab"]);
  const current = view.tabs.some((tab) => tab.key === requested) ? requested : "review";
  return (
    <PageFrame
      width="reading"
      header={
        <PageHeader
          title="Actions"
          crumbs={[{ label: client.name, href: `/c/${client.id}` }]}
          meta={view.meta === undefined ? undefined : `${view.meta}${sample}`}
          actions={view.empty ? undefined : <RunChecks clientId={client.id} />}
        />
      }
    >
      {view.empty ? (
        <Card>
          <EmptyState
            title="No Actions yet"
            action={
              <Button asChild>
                <Link href={`/c/${client.id}/settings`}>Open Connections and agents</Link>
              </Button>
            }
          >
            The checks raise Actions after the first data sync. Connect{" "}
            {client.businessModel === "lead_gen" ? "an ad account" : "Shopify and an ad account"} for this client to
            start.
          </EmptyState>
        </Card>
      ) : (
        <Tabs defaultValue={current} className="flex min-w-0 flex-col gap-4">
          <TabsList aria-label="Actions by status">
            {view.tabs.map((tab) => (
              <TabsTrigger key={tab.key} value={tab.key} label={tab.label} count={tab.count} />
            ))}
          </TabsList>
          <KpiRow>
            {view.kpis.map((kpi) => (
              <Stat key={kpi.label} label={kpi.label} value={<Value value={kpi.value} spelled />} hint={kpi.hint} />
            ))}
          </KpiRow>
          {view.tabs.map((tab) => (
            <TabsContent key={tab.key} value={tab.key} className="min-w-0">
              <ActionTable clientId={client.id} tab={tab} />
            </TabsContent>
          ))}
        </Tabs>
      )}
    </PageFrame>
  );
}
