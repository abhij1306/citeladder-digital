import { DEMO_CLIENT_SLUG, defaultGoalMonth, formatLocalDate, localDate } from "@citeladder/core";
import { agencyDetails, clientReportRows, sourceSpans, type ReportRow } from "@citeladder/db";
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
} from "@citeladder/ui";
import type { Metadata } from "next";
import { AgencyNotice } from "./agency-notice";
import { requireClient } from "@/lib/clients";
import { database } from "@/lib/db";
import { monthTitle } from "@/lib/goals";
import { reportMonths } from "@/lib/reports";
import { NewReport } from "./new-report";

export const metadata: Metadata = { title: "Reports" };

function ReportTable({ path, rows }: Readonly<{ path: string; rows: readonly ReportRow[] }>) {
  return (
    <CardFlush>
      <Table minWidth={560} label="Client reports">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead identity>Month</TableHead>
            <TableHead>Numbers read on</TableHead>
            <TableHead>Last changed by</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.month}>
              <TableCell identity>
                <TableRowLink href={`${path}/${row.month}`}>{monthTitle(row.month)}</TableRowLink>
              </TableCell>
              <TableCell className="whitespace-nowrap tabular-nums">{formatLocalDate(row.takenOn)}</TableCell>
              <TableCell className="max-w-[240px] truncate" title={row.changedBy}>
                {row.changedBy}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </CardFlush>
  );
}

export default async function ReportsPage({ params }: Readonly<PageProps<"/c/[client]/reports">>) {
  const client = await requireClient((await params).client);
  const db = database();
  const today = localDate(new Date(), client.timezone);
  const [rows, agency, spans] = await Promise.all([
    clientReportRows(db, client.id),
    agencyDetails(db),
    sourceSpans(db, { clientId: client.id, timeZone: client.timezone }),
  ]);
  const taken = new Set(rows.map((row) => row.month));
  const months = reportMonths(today)
    .filter((month) => !taken.has(month))
    .map((month) => ({ month, title: monthTitle(month) }));
  const newest = defaultGoalMonth(today, spans);
  const running = newest === today.slice(0, 7);
  const finished = months.filter(({ month }) => (running ? month < newest : month <= newest));
  const suggested = finished[0]?.month ?? months[0]?.month;
  const create =
    suggested === undefined ? null : <NewReport clientId={client.id} months={months} suggested={suggested} />;
  return (
    <PageFrame
      header={
        <PageHeader
          title="Reports"
          crumbs={[{ label: client.name, href: `/c/${client.id}` }, { label: "Plan" }]}
          meta={client.id === DEMO_CLIENT_SLUG ? "Sample data" : undefined}
          actions={rows.length === 0 ? null : create}
        />
      }
    >
      {agency === null ? <AgencyNotice /> : null}
      <Card aria-labelledby="client-reports">
        <CardHeader titleId="client-reports" title="Monthly reports" />
        {rows.length === 0 ? (
          <EmptyState title="No reports yet" action={create}>
            A report turns a month&apos;s results, finished work and next steps into a PDF to send to the client.
          </EmptyState>
        ) : (
          <ReportTable path={`/c/${client.id}/reports`} rows={rows} />
        )}
      </Card>
    </PageFrame>
  );
}
