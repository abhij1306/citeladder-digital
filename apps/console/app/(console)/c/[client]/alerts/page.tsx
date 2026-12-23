import { alertBoard } from "@citeladder/db";
import {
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
import { alertsView, type AlertView } from "@/lib/alerts";
import { requireUser } from "@/lib/auth/viewer";
import { requireClient } from "@/lib/clients";
import { database } from "@/lib/db";
import { screenMeta } from "@/lib/screen-meta";
import { RecipientsCard } from "./recipients-card";
import { RulesCard } from "./rules-card";

export const metadata: Metadata = { title: "Alerts" };

function RecentAlerts({ alerts, timeZone }: Readonly<{ alerts: readonly AlertView[]; timeZone: string }>) {
  return (
    <Card aria-labelledby="recent-title">
      <CardHeader titleId="recent-title" title="Recent alerts" meta={`Newest first · Times in ${timeZone}`} />
      {alerts.length === 0 ? (
        <EmptyState title="No alerts yet">
          Spend, sales, stock, connections and new Actions are checked hourly from 08:50 to 21:50 IST. Anything unusual
          shows here.
        </EmptyState>
      ) : (
        <CardFlush>
          <Table minWidth={720} label="Alert list">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead identity>Alert</TableHead>
                <TableHead>Why</TableHead>
                <TableHead>Raised</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {alerts.map((alert) => (
                <TableRow key={alert.id}>
                  <TableCell identity className="py-2 whitespace-normal">
                    <span className="flex min-w-0 flex-col gap-1">
                      <TableRowLink href={alert.href} className="whitespace-normal">
                        {alert.title}
                      </TableRowLink>
                      <Text tone="secondary">{alert.detail}</Text>
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <Text tone="secondary">{alert.rule}</Text>
                  </TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums">{alert.raised}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardFlush>
      )}
    </Card>
  );
}

export default async function AlertsPage({ params }: Readonly<PageProps<"/c/[client]/alerts">>) {
  const [client, viewer] = await Promise.all([requireClient((await params).client), requireUser()]);
  const view = alertsView(await alertBoard(database(), client.id), {
    id: client.id,
    timeZone: client.timezone,
    sellsOnline: client.businessModel === "ecommerce",
  });
  const admin = viewer.user.role === "admin";
  return (
    <PageFrame
      header={
        <PageHeader
          title="Alerts"
          crumbs={[{ label: client.name, href: `/c/${client.id}` }]}
          meta={screenMeta(client.id)}
        />
      }
    >
      <RecentAlerts alerts={view.recent} timeZone={client.timezone} />
      <RecipientsCard clientId={client.id} recipients={view.recipients} admin={admin} />
      <RulesCard clientId={client.id} rules={view.rules} admin={admin} />
    </PageFrame>
  );
}
