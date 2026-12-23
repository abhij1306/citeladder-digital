import { DEFAULT_TIMEZONE, LIMITS, localDate } from "@citeladder/core";
import { clientsOverview } from "@citeladder/db";
import {
  Badge,
  Button,
  Card,
  CardFlush,
  CardHeader,
  Delta,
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
import { PeriodFilter } from "@/components/period-filter";
import { requireUser } from "@/lib/auth/viewer";
import { clientRows, type ClientRowView } from "@/lib/client-overview";
import { activeClients } from "@/lib/clients";
import { database } from "@/lib/db";
import { insightWindow } from "@/lib/insights";
import { single } from "@/lib/search-params";

export const metadata: Metadata = { title: "All clients" };

function listMeta(count: number): string {
  const first = count < LIMITS.adminListRows ? "" : `First ${LIMITS.adminListRows} by name · `;
  return `${first}Those that need attention first`;
}

function ClientTable({ rows, period }: Readonly<{ rows: readonly ClientRowView[]; period: string }>) {
  return (
    <Table minWidth={860} label="Client figures">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead identity>Client</TableHead>
          <TableHead>Status</TableHead>
          <TableHead numeric>Revenue or leads</TableHead>
          <TableHead numeric>Change</TableHead>
          <TableHead numeric>Spend</TableHead>
          <TableHead numeric>Return or cost</TableHead>
          <TableHead numeric>Open Actions</TableHead>
          <TableHead numeric>Ad data up to</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={row.id}>
            <TableCell identity>
              <TableRowLink href={`/c/${row.id}?${new URLSearchParams({ period })}`}>{row.name}</TableRowLink>
            </TableCell>
            <TableCell className="whitespace-nowrap">
              <Badge tone={row.status.tone}>{row.status.word}</Badge>
            </TableCell>
            <TableCell numeric>
              <Value value={row.result} />
            </TableCell>
            <TableCell numeric>
              {row.change === undefined ? (
                <Value value={{ kind: "absent", reason: "not_applicable" }} />
              ) : (
                <Delta change={row.change} />
              )}
            </TableCell>
            <TableCell numeric>
              <Value value={row.spend} />
            </TableCell>
            <TableCell numeric>
              <Value value={row.efficiency} />
            </TableCell>
            <TableCell numeric>{row.open.toLocaleString("en-IN")}</TableCell>
            <TableCell numeric className="whitespace-nowrap">
              <Value value={row.adsThrough} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export default async function AllClientsPage({ searchParams }: Readonly<PageProps<"/clients">>) {
  const [viewer, clients, query] = await Promise.all([requireUser(), activeClients(), searchParams]);
  const requested = single(query["period"]);
  const now = new Date();
  const windowIn = (timeZone: string, period = requested) =>
    insightWindow(period, { today: localDate(now, timeZone), timeZone });
  const shared = windowIn(DEFAULT_TIMEZONE);
  const overviews = await clientsOverview(
    database(),
    clients.map((client) => {
      const { period, previous } = windowIn(client.timezone, shared.param);
      return {
        clientId: client.id,
        timeZone: client.timezone,
        businessModel: client.businessModel,
        period,
        previous,
      };
    }),
  );
  const admin = viewer.user.role === "admin";
  return (
    <PageFrame
      header={
        <PageHeader
          title="All clients"
          meta={shared.comparison}
          actions={
            clients.length === 0 ? undefined : (
              <PeriodFilter path="/clients" window={shared} today={localDate(now, DEFAULT_TIMEZONE)} />
            )
          }
        />
      }
    >
      <Card aria-labelledby="clients-title">
        <CardHeader titleId="clients-title" title="Clients" meta={listMeta(clients.length)} />
        {clients.length === 0 ? (
          <EmptyState
            title="No clients yet"
            action={
              admin ? (
                <Button asChild variant="primary">
                  <Link href="/admin">Add client</Link>
                </Button>
              ) : undefined
            }
          >
            {admin
              ? "Each client gets its own data, checks and Actions. Add the first one in Admin."
              : "Each client gets its own data, checks and Actions. Ask an admin to add the first one."}
          </EmptyState>
        ) : (
          <>
            <CardFlush>
              <ClientTable rows={clientRows(clients, overviews)} period={shared.param} />
            </CardFlush>
            <Text as="p" variant="caption" tone="secondary" className="m-0 border-t border-border px-4 py-3">
              Revenue counts Shopify orders matched to a campaign. Cost per lead divides spend by the leads that came
              from a campaign channel.
            </Text>
          </>
        )}
      </Card>
    </PageFrame>
  );
}
