import { CHECK_KEYS, formatLocalDate, LIMITS, localDate, zonedMidnight } from "@citeladder/core";
import {
  agentBoard,
  clientConnections,
  marketplaceDataDays,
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
  formatUsdMicros,
  scheduleLabel,
  shortDate,
  shortDateTime,
} from "@/lib/settings";
import { CHANNEL_LEVELS, channelName } from "@/lib/marketplaces";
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
    cost: formatUsdMicros(row.costUsdMicros),
    enabled: row.enabled,
  };
}

function ConnectionsTable({ rows, timeZone }: Readonly<{ rows: readonly ConnectionRow[]; timeZone: string }>) {
  return (
    <Table minWidth={720}>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead identity>Source</TableHead>
          <TableHead>Through</TableHead>
          <TableHead>Access</TableHead>
          <TableHead>Last sync</TableHead>
          <TableHead>State</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {[...rows]
          .sort((a, b) => sourceRank(a) - sourceRank(b))
          .map((row) => {
            const info = CONNECTION_INFO[row.kind];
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
                  <Text tone="secondary">{info.through}</Text>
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
                <TableCell>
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
  const [connections, board, channelDays] = await Promise.all([
    clientConnections(db, client.id),
    agentBoard(db, {
      clientId: client.id,
      since: new Date(now.getTime() - LIMITS.agentStatsDays * DAY_MS),
      todayFrom: zonedMidnight(localDate(now, client.timezone), client.timezone),
    }),
    marketplaceDataDays(db, { clientId: client.id, timeZone: client.timezone }),
  ]);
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
          crumbs={[{ label: client.name }, { label: "Settings" }]}
          meta={`Agent cost today ${formatUsdMicros(board.todayCostUsdMicros)}`}
          actions={<AddConnection clientId={client.id} allowed={admin} />}
        />
      }
    >
      <Card aria-labelledby="connections-title">
        <CardHeader
          titleId="connections-title"
          title="Data connections"
          meta={connectionsMeta(connections, client.timezone)}
        />
        {connections.rows.length === 0 ? (
          <EmptyState title="No connections yet">
            Add the client&apos;s store and ad accounts with Add connection. Each one turns healthy after its first
            sync.
          </EmptyState>
        ) : (
          <CardFlush>
            <ConnectionsTable rows={connections.rows} timeZone={client.timezone} />
          </CardFlush>
        )}
      </Card>
      {channelDays.length === 0 ? null : <SalesChannelsCard days={channelDays} />}
      <AgentsCard clientId={client.id} agents={agents} canToggle={admin} />
    </PageFrame>
  );
}
