import { skillChoices, skillInputsOf, skillRunDetail, type SkillRunDetail } from "@citeladder/db";
import {
  AiSummary,
  Badge,
  Card,
  CardBody,
  CardFlush,
  CardHeader,
  CopyButton,
  EmptyState,
  ErrorState,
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
  Text,
  Value,
} from "@citeladder/ui";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";
import { LiveRefresh } from "@/components/live-refresh";
import { requireClient } from "@/lib/clients";
import { database } from "@/lib/db";
import { formatCount } from "@/lib/insights";
import { screenMeta } from "@/lib/screen-meta";
import { shortDateTime } from "@/lib/settings";
import {
  actionLook,
  choiceNames,
  evidenceItems,
  findingSources,
  inputsSummary,
  inrPerUsd,
  isOpenRun,
  runTime,
  SKILL_STATUS_LOOK,
  agentCost,
} from "@/lib/skills";
import { ExportReport, RetryRun } from "./report-controls";

export const metadata: Metadata = { title: "Skill report" };

type Report = NonNullable<SkillRunDetail["report"]>;

const LIVE_LINE: Readonly<Record<"queued" | "running", string>> = {
  queued: "Queued. The run starts when the worker picks it up.",
  running: "Running: reading data and writing the report.",
};

function LiveStatus({ status }: Readonly<{ status: "queued" | "running" }>) {
  return (
    <Card aria-label="Run status" className="px-4 py-3">
      <LiveRefresh />
      <output className="m-0 flex items-center gap-2 text-sm leading-5 text-foreground">
        <span aria-hidden className="size-2 shrink-0 animate-pulse rounded-full bg-accent motion-reduce:animate-none" />
        {LIVE_LINE[status]}
      </output>
    </Card>
  );
}

function summaryMeta(report: Report): { meta?: string } {
  return report.partial ? { meta: "Partial report" } : {};
}

function StoppedNotice({ run }: Readonly<{ run: SkillRunDetail }>) {
  const what =
    run.status === "budget_stopped"
      ? "The run reached its token budget and stopped."
      : `The run failed: ${run.error ?? "no reason was recorded"}.`;
  return (
    <Card>
      <ErrorState
        what={run.report === null ? what : `${what} The findings below are partial.`}
        reference={run.id}
        retry={<RetryRun clientId={run.clientId} skillKey={run.skillKey} inputs={run.inputs} />}
        copy={<CopyButton value={run.id} label="Copy reference" />}
      />
    </Card>
  );
}

function Findings({ report }: Readonly<{ report: Report }>) {
  return (
    <Card aria-labelledby="report-findings">
      <CardHeader
        titleId="report-findings"
        title="Findings"
        meta={report.partial ? "Partial: the run stopped before it finished" : undefined}
      />
      {report.findings.length === 0 ? (
        <EmptyState title="No findings">The run read the data and found nothing to report.</EmptyState>
      ) : (
        <CardFlush>
          <Table minWidth={720} label="Findings table">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="min-w-48">Finding</TableHead>
                <TableHead identity>Detail</TableHead>
                <TableHead>Evidence</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {report.findings.map((finding, index) => (
                <TableRow key={`${finding.title}-${index}`} className="align-top">
                  <TableCell className="py-2 font-medium [overflow-wrap:anywhere]">{finding.title}</TableCell>
                  <TableCell identity className="py-2 whitespace-normal [overflow-wrap:anywhere]">
                    {finding.detail}
                  </TableCell>
                  <TableCell className="py-2 whitespace-nowrap text-muted-foreground">
                    {findingSources(finding)}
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

function Evidence({ report }: Readonly<{ report: Report }>) {
  const items = evidenceItems(report.findings);
  if (items.length === 0) return null;
  return (
    <Card aria-labelledby="report-evidence">
      <CardHeader titleId="report-evidence" title="Evidence" meta="Queries and platform reads behind the findings" />
      <CardBody>
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {items.map((item) => (
            <li key={item.key} className="flex min-w-0 flex-col gap-1">
              <Text variant="label">{item.source}</Text>
              <code className="block rounded-sm bg-muted px-3 py-2 font-mono text-[13px] leading-5 whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]">
                {item.detail}
              </code>
            </li>
          ))}
        </ul>
      </CardBody>
    </Card>
  );
}

function RaisedActions({ run, clientId }: Readonly<{ run: SkillRunDetail; clientId: string }>) {
  return (
    <Card aria-labelledby="report-actions">
      <CardHeader titleId="report-actions" title="Actions raised" meta="Each one waits in To review" />
      {run.actions.length === 0 ? (
        <EmptyState title="No Actions raised">This run proposed no change.</EmptyState>
      ) : (
        <CardFlush>
          <Table label="Actions raised table">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead identity>Action</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {run.actions.map((action) => {
                const look = actionLook(action.status);
                return (
                  <TableRow key={action.id}>
                    <TableCell identity>
                      <TableRowLink href={`/c/${clientId}/actions/${action.id}`}>{action.title}</TableRowLink>
                    </TableCell>
                    <TableCell>
                      <Badge tone={look.tone}>{look.word}</Badge>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardFlush>
      )}
    </Card>
  );
}

function Caveats({ report }: Readonly<{ report: Report }>) {
  if (report.caveats.length === 0) return null;
  return (
    <Card aria-labelledby="report-caveats">
      <CardHeader titleId="report-caveats" title="Caveats" />
      <CardBody>
        <ul className="m-0 flex flex-col gap-2 pl-5">
          {report.caveats.map((caveat, index) => (
            <Text as="li" key={`${index}-${caveat}`}>
              {caveat}
            </Text>
          ))}
        </ul>
      </CardBody>
    </Card>
  );
}

export default async function SkillReportPage({ params }: Readonly<PageProps<"/c/[client]/skills/runs/[run]">>) {
  const { client: slug, run: runId } = await params;
  const client = await requireClient(slug);
  const id = z.uuid().safeParse(runId);
  if (!id.success) notFound();
  const db = database();
  const run = await skillRunDetail(db, id.data);
  if (run?.clientId !== client.id) notFound();
  const [inputs, choices] = await Promise.all([skillInputsOf(db, run.skillKey), skillChoices(db, client.id)]);
  const rate = inrPerUsd();
  const look = SKILL_STATUS_LOOK[run.status];
  const started = shortDateTime(run.startedAt, client.timezone);
  const summary = inputs === undefined ? undefined : inputsSummary(inputs, run.inputs, choiceNames(choices));
  const report = run.report;
  return (
    <PageFrame
      width="reading"
      header={
        <PageHeader
          title={run.title}
          crumbs={[
            { label: client.name, href: `/c/${client.id}` },
            { label: "Skills", href: `/c/${client.id}/skills` },
          ]}
          meta={screenMeta(client.id, `Run by ${run.startedBy} · ${started}`)}
          actions={
            run.reportMd === null ? undefined : (
              <ExportReport markdown={run.reportMd} href={`/api/skill-runs/${run.id}/markdown`} />
            )
          }
        />
      }
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Badge tone={look.tone}>{look.word}</Badge>
        {summary === undefined ? null : (
          <Text variant="caption" tone="secondary" className="min-w-0 [overflow-wrap:anywhere]">
            {summary}
          </Text>
        )}
      </div>
      {run.status === "queued" || run.status === "running" ? <LiveStatus status={run.status} /> : null}
      {run.status === "failed" || run.status === "budget_stopped" ? <StoppedNotice run={run} /> : null}
      {report === null ? null : <AiSummary {...summaryMeta(report)}>{report.answer}</AiSummary>}
      {isOpenRun(run.status) ? null : (
        <KpiRow>
          <Stat label="Cost" value={agentCost(run.costUsdMicros, rate)} hint={`Agent cost at ₹${rate} a US dollar`} />
          <Stat
            label="Run time"
            value={<Value value={runTime(run)} spelled />}
            hint="From the start of the run to its report"
          />
          <Stat
            label="Findings"
            value={
              report === null ? (
                <Value value={{ kind: "absent", reason: "unavailable" }} spelled />
              ) : (
                formatCount(report.findings.length)
              )
            }
          />
          <Stat label="Actions raised" value={formatCount(run.actions.length)} />
        </KpiRow>
      )}
      {report === null ? null : (
        <>
          <Findings report={report} />
          <Evidence report={report} />
          <RaisedActions run={run} clientId={client.id} />
          <Caveats report={report} />
        </>
      )}
    </PageFrame>
  );
}
