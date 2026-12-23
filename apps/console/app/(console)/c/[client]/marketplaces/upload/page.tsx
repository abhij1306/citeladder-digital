import { localDate } from "@citeladder/core";
import { importedPeriods, REPORT_FORMATS, reportImports } from "@citeladder/db";
import {
  Card,
  CardBody,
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
} from "@citeladder/ui";
import type { Metadata } from "next";
import { requireClientWith } from "@/lib/clients";
import { database } from "@/lib/db";
import { channelName, missingPeriods, periodLabel } from "@/lib/marketplaces";
import { rejectionText, type ReportOption } from "@/lib/report-upload";
import { screenMeta } from "@/lib/screen-meta";
import { ReportForm } from "./report-form";

export const metadata: Metadata = { title: "Upload report" };

const KIND_WORDS = { sales: "sales", ads: "ads" } as const;
const REJECTED_ROWS = 50;

const OPTIONS: readonly ReportOption[] = REPORT_FORMATS.map((format) => ({
  value: `${format.channel}:${format.reportType}`,
  label: `${channelName(format.channel)} ${KIND_WORDS[format.kind]} (${format.reportType})`,
  columns: format.columns.join(", "),
}));

export default async function UploadReportPage({ params }: Readonly<PageProps<"/c/[client]/marketplaces/upload">>) {
  const client = await requireClientWith((await params).client, "marketplaces");
  const [imports, periods] = await Promise.all([
    reportImports(database(), client.id),
    importedPeriods(database(), client.id),
  ]);
  const missing = missingPeriods(periods, localDate(new Date(), client.timezone));
  const rejected = imports
    .filter((row) => row.state === "rejected")
    .flatMap((row) =>
      row.rejections.map((rejection) => ({
        key: `${row.importId}-${rejection.row}-${rejection.reason}`,
        report: `${channelName(row.channel)} ${row.reportType}`,
        period: periodLabel(row.periodFrom, row.periodTo),
        reason: rejectionText(rejection),
      })),
    )
    .slice(0, REJECTED_ROWS);
  return (
    <PageFrame
      header={
        <PageHeader
          title="Upload report"
          crumbs={[
            { label: client.name, href: `/c/${client.id}` },
            { label: "Marketplaces", href: `/c/${client.id}/marketplaces` },
          ]}
          meta={screenMeta(client.id)}
        />
      }
    >
      <div className="grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-2">
        <Card aria-labelledby="upload-form">
          <CardHeader titleId="upload-form" title="Portal report" />
          <CardBody>
            <ReportForm clientId={client.id} options={OPTIONS} />
          </CardBody>
        </Card>
        <Card aria-labelledby="missing-periods">
          <CardHeader titleId="missing-periods" title="Missing periods" meta="Days with no imported report" />
          {missing.length === 0 ? (
            <EmptyState title="No gaps">
              {periods.length === 0
                ? "Gaps appear here once a report is imported."
                : "Every imported report is up to date."}
            </EmptyState>
          ) : (
            <CardFlush>
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead identity>Report</TableHead>
                    <TableHead>Missing</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {missing.map((gap) => (
                    <TableRow key={gap.key}>
                      <TableCell identity>{`${gap.channel} ${gap.report}`}</TableCell>
                      <TableCell>{gap.period}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardFlush>
          )}
        </Card>
      </div>
      <Card aria-labelledby="rejected-rows">
        <CardHeader titleId="rejected-rows" title="Rows rejected" meta="From rejected uploads, newest first" />
        {rejected.length === 0 ? (
          <EmptyState title="No rejected rows">Rows a report could not use are listed here with the reason.</EmptyState>
        ) : (
          <CardFlush>
            <Table minWidth={720} label="Rejected row reasons">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead identity>Reason</TableHead>
                  <TableHead>Report</TableHead>
                  <TableHead>Period</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rejected.map((row) => (
                  <TableRow key={row.key}>
                    <TableCell identity>{row.reason}</TableCell>
                    <TableCell className="whitespace-nowrap">{row.report}</TableCell>
                    <TableCell className="whitespace-nowrap">{row.period}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardFlush>
        )}
      </Card>
    </PageFrame>
  );
}
