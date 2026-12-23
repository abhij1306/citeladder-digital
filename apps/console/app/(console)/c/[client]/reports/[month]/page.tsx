import { DEMO_CLIENT_SLUG, formatLocalDate, monthSchema, type ReportWork } from "@citeladder/core";
import { agencyDetails, clientReport } from "@citeladder/db";
import {
  Absence,
  Badge,
  Button,
  Card,
  CardFlush,
  CardHeader,
  PageFrame,
  PageHeader,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Text,
} from "@citeladder/ui";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireClient } from "@/lib/clients";
import { database } from "@/lib/db";
import { reportView, type ReportView } from "@/lib/reports";
import { AgencyNotice } from "../agency-notice";
import { ReportActions } from "./report-actions";
import { ReportForm, type WorkChoice } from "./report-form";

export const metadata: Metadata = { title: "Report" };

function NumbersCard({ view, takenOn }: Readonly<{ view: ReportView; takenOn: string }>) {
  return (
    <Card aria-labelledby="report-numbers">
      <CardHeader
        titleId="report-numbers"
        title="Numbers in the report"
        meta={`Read on ${formatLocalDate(takenOn)}, compared with ${view.previousName}`}
      />
      <CardFlush>
        <Table minWidth={560} label="Results, changes and goals">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead identity>Result</TableHead>
              <TableHead numeric>Value</TableHead>
              <TableHead numeric>Change</TableHead>
              <TableHead numeric>Goal</TableHead>
              <TableHead>Against goal</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {view.figures.map((figure) => (
              <TableRow key={figure.key}>
                <TableCell identity>{figure.label}</TableCell>
                <TableCell numeric>{figure.value ?? <Absence reason="not_measured" />}</TableCell>
                <TableCell numeric>{figure.change ?? <Absence reason="not_measured" />}</TableCell>
                <TableCell numeric>{figure.target ?? <Absence reason="not_set" />}</TableCell>
                <TableCell>
                  {figure.verdict === null ? (
                    <Absence reason="not_applicable" />
                  ) : (
                    <Badge tone={figure.verdict.tone}>{figure.verdict.word}</Badge>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardFlush>
    </Card>
  );
}

function choices(work: readonly ReportWork[], hidden: ReadonlySet<string>): WorkChoice[] {
  return work.map((item) => ({
    id: item.id,
    title: item.title,
    detail: item.result ?? formatLocalDate(item.on),
    shown: !hidden.has(item.id),
  }));
}

export default async function ReportPage({ params }: Readonly<PageProps<"/c/[client]/reports/[month]">>) {
  const { client: slug, month: requested } = await params;
  const client = await requireClient(slug);
  const month = monthSchema.safeParse(requested);
  if (!month.success) notFound();
  const db = database();
  const [report, agency] = await Promise.all([
    clientReport(db, { clientId: client.id, month: month.data }),
    agencyDetails(db),
  ]);
  if (report === null) notFound();
  const view = reportView(month.data, report);
  const hidden = new Set(report.hidden);
  const url = `/api/c/${client.id}/reports/${month.data}`;
  const list = `/c/${client.id}/reports`;
  return (
    <PageFrame
      width="reading"
      header={
        <PageHeader
          title={`Report for ${view.title}`}
          crumbs={[
            { label: client.name, href: `/c/${client.id}` },
            { label: "Reports", href: list },
          ]}
          meta={client.id === DEMO_CLIENT_SLUG ? "Sample data" : undefined}
          actions={
            <>
              <ReportActions url={url} list={list} title={`The report for ${view.title}`} />
              <Button asChild>
                <a href={`${url}/pdf?open`} target="_blank" rel="noreferrer">
                  Open PDF
                </a>
              </Button>
              <Button asChild variant="primary">
                <a href={`${url}/pdf`} download>
                  Download PDF
                </a>
              </Button>
            </>
          }
        />
      }
    >
      {agency === null ? <AgencyNotice /> : null}
      {view.missing.map((line) => (
        <Text key={line} as="p" role="status" tone="secondary" className="m-0">
          {line}
        </Text>
      ))}
      <ReportForm
        key={report.updatedAt.toISOString()}
        url={url}
        summary={report.summary}
        done={choices(report.snapshot.done, hidden)}
        next={choices(report.snapshot.next, hidden)}
      />
      <NumbersCard view={view} takenOn={report.takenOn} />
    </PageFrame>
  );
}
