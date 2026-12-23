import { CHECK_KEYS, formatLocalDate, LIMITS, localDate, zonedMidnight } from "@citeladder/core";
import {
  agentBoard,
  clientConnections,
  directSourcesOf,
  marketplaceDataDays,
  sourceRecords,
  type AgentRow,
  type ChannelDay,
  type ConnectionList,
  type ConnectionRow,
} from "@citeladder/db";
import {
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
  Text,
  type BadgeTone,
} from "@citeladder/ui";
import type { Metadata } from "next";
import { requireUser } from "@/lib/auth/viewer";
import { requireClient } from "@/lib/clients";
import { database } from "@/lib/db";
import {
  CHECK_INFO,
  CONNECTION_INFO,
  CONNECTION_STATE_WORDS,
  scheduleLabel,
  shortDate,
  shortDateTime,
} from "@/lib/settings";
import { agentCost, inrPerUsd } from "@/lib/skills";
import { CHANNEL_LEVELS, channelName } from "@/lib/marketplaces";
import { SetupCard } from "@/components/sources/setup-card";
import { ManageSource } from "@/components/sources/source-dialogs";
import {
  setupFor,
  sourceView,
  throughLabel,
  type SourceFacts,
  type SourceView,
  type StoredSource,
} from "@/lib/source-view";
import { screenMeta } from "@/lib/screen-meta";
import { AddConnection } from "./add-connection";
import { AgentsCard, type AgentView } from "./agents-card";

export const metadata: Metadata = { title: "Connections and agents" };

const STATE_TONE: Readonly<Record<ConnectionRow["state"], BadgeTone>> = {
  healthy: "positive",
  attention: "warning",
  off: "neutral",
};

const DAY_MS = 86_400_000;

function connectionsMeta(list: ConnectionList, timeZone: string): string | undefined {
  if (list.rows.length === 0) return undefined;
  const zone = `Times in ${timeZone}`;
  return list.truncated ? `First ${LIMITS.connectionRows} shown · ${zone}` : zone;
}
const SOURCE_ORDER = Object.keys(CONNECTION_INFO);
const sourceRank = (row: ConnectionRow) => SOURCE_ORDER.indexOf(row.kind);

function agentView(row: AgentRow, timeZone: string): AgentView {
  const info = CHECK_INFO[row.checkKey];
  return {
    checkKey: row.checkKey,
    name: info.name,
    reads: info.reads,
    schedule: scheduleLabel(row.scheduleCron),
    lastRun:
      row.lastRun === null ? null : { date: shortDate(row.lastRun.startedAt, timeZone), status: row.lastRun.status },
    actions: row.actions,
    accepted: row.accepted,
    cost: agentCost(row.costUsdMicros, inrPerUsd()),
    enabled: row.enabled,
  };
}

function managedSource(row: ConnectionRow, facts: SourceFacts): (SourceView & { stored: StoredSource }) | null {
  const direct = facts.direct.find((entry) => entry.connectionId === row.id);
  if (direct === undefined) return null;
  const view = sourceView(direct.source, facts);
  return view.stored === null ? null : { ...view, stored: view.stored };
}

function ConnectionsTable({
  clientId,
  facts,
  admin,
}: Readonly<{ clientId: string; facts: SourceFacts; admin: boolean }>) {
  const { connections: rows, timeZone } = facts;
  return (
    <Table minWidth={720}>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead identity>Source</TableHead>
          <TableHead>Through</TableHead>
          <TableHead>Access</TableHead>
          <TableHead>Last sync</TableHead>
          <TableHead>State</TableHead>
          <TableHead>
            <span className="sr-only">Manage</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {[...rows]
          .sort((a, b) => sourceRank(a) - sourceRank(b))
          .map((row) => {
            const info = CONNECTION_INFO[row.kind];
            const managed = managedSource(row, facts);
            return (
              <TableRow key={row.id}>
                <TableCell identity>
                  <span className="flex min-w-0 items-baseline gap-2" title={`${info.source}: ${row.externalRef}`}>
                    <Text variant="label" className="shrink-0">
                      {info.source}
                    </Text>
                    <Text tone="secondary" className="min-w-0 truncate">
                      {row.externalRef}
                    </Text>
                  </span>
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  <Text tone="secondary">{throughLabel(row, info.through)}</Text>
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  <Text tone="secondary">{info.access}</Text>
                </TableCell>
                <TableCell className="whitespace-nowrap tabular-nums">
                  {row.lastSyncAt === null ? (
                    <Text tone="secondary">Not synced yet</Text>
                  ) : (
                    shortDateTime(row.lastSyncAt, timeZone)
                  )}
                </TableCell>
                <TableCell title={row.lastError ?? undefined}>
                  <Badge tone={STATE_TONE[row.state]}>{CONNECTION_STATE_WORDS[row.state]}</Badge>
                </TableCell>
                <TableCell className="w-0">
                  {managed === null ? null : (
                    <ManageSource clientId={clientId} view={managed} stored={managed.stored} admin={admin} size="sm" />
                  )}
                </TableCell>
              </TableRow>
            );
          })}
      </TableBody>
    </Table>
  );
}

function SalesChannelsCard({ days }: Readonly<{ days: readonly ChannelDay[] }>) {
  return (
    <Card aria-labelledby="sales-channels-title">
      <CardHeader
        titleId="sales-channels-title"
        title="Sales channels"
        meta="Level of access and the newest day of data"
      />
      <CardFlush>
        <Table minWidth={720} label="Sales channel levels">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead identity>Channel</TableHead>
              <TableHead>Level</TableHead>
              <TableHead>Through</TableHead>
              <TableHead>Last data</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {days.map((row) => (
              <TableRow key={row.channel}>
                <TableCell identity>
                  <Text variant="label">{channelName(row.channel)}</Text>
                </TableCell>
                <TableCell className="whitespace-nowrap">{CHANNEL_LEVELS[row.channel].level}</TableCell>
                <TableCell className="whitespace-nowrap">
                  <Text tone="secondary">{CHANNEL_LEVELS[row.channel].detail}</Text>
                </TableCell>
                <TableCell className="whitespace-nowrap tabular-nums">{formatLocalDate(row.lastOn)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardFlush>
    </Card>
  );
}

export default async function SettingsPage({ params }: Readonly<PageProps<"/c/[client]/settings">>) {
  const [client, viewer] = await Promise.all([requireClient((await params).client), requireUser()]);
  const now = new Date();
  const db = database();
  const [connections, board, channelDays, direct, records] = await Promise.all([
    clientConnections(db, client.id),
    agentBoard(db, {
      clientId: client.id,
      since: new Date(now.getTime() - LIMITS.agentStatsDays * DAY_MS),
      todayFrom: zonedMidnight(localDate(now, client.timezone), client.timezone),
    }),
    marketplaceDataDays(db, { clientId: client.id, timeZone: client.timezone }),
    directSourcesOf(db, client.id),
    sourceRecords(db, client.id),
  ]);
  const facts: SourceFacts = { connections: connections.rows, direct, records, timeZone: client.timezone };
  const setup = setupFor(client.businessModel, facts);
  const admin = viewer.user.role === "admin";
  const agents = [...board.agents]
    .sort((a, b) => CHECK_KEYS.indexOf(a.checkKey) - CHECK_KEYS.indexOf(b.checkKey))
    .map((row) => agentView(row, client.timezone));
  return (
    <PageFrame
      width="reading"
      header={
        <PageHeader
          title="Connections and agents"
          crumbs={[{ label: client.name, href: `/c/${client.id}` }, { label: "Settings" }]}
          meta={screenMeta(client.id, `Agent cost today ${agentCost(board.todayCostUsdMicros, inrPerUsd())}`)}
          actions={<AddConnection clientId={client.id} allowed={admin} />}
        />
      }
    >
      {setup.ready ? null : <SetupCard clientId={client.id} setup={setup} admin={admin} />}
      <Card aria-labelledby="connections-title">
        <CardHeader
          titleId="connections-title"
          title="Data connections"
          meta={connectionsMeta(connections, client.timezone)}
        />
        {connections.rows.length === 0 ? (
          <EmptyState title="No connections yet">
            Accounts you connect are listed here with the time of their last sync.
          </EmptyState>
        ) : (
          <CardFlush>
            <ConnectionsTable clientId={client.id} facts={facts} admin={admin} />
          </CardFlush>
        )}
      </Card>
      {channelDays.length === 0 ? null : <SalesChannelsCard days={channelDays} />}
      <AgentsCard clientId={client.id} agents={agents} canToggle={admin} />
    </PageFrame>
  );
}
