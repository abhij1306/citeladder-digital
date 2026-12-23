import { DEMO_CLIENT_SLUG } from "@citeladder/core";
import { pageAuditById, pageFixesFor, type PageAuditRow, type PageFindingRow, type PageFix } from "@citeladder/db";
import { Badge, Card, CardBody, CardHeader, EmptyState, PageFrame, PageHeader, Text } from "@citeladder/ui";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";
import { LiveRefresh } from "@/components/live-refresh";
import { requireClient } from "@/lib/clients";
import { database } from "@/lib/db";
import { AREA_LABELS, byArea, checkedOn, measuredLines, pagePath, partlyRead, SEVERITY_LOOK } from "@/lib/page-audits";
import { CheckPage } from "../check-page";
import { SendFix } from "./send-fix";

export const metadata: Metadata = { title: "Page check" };

const STATUS_TEXT: Readonly<Record<PageAuditRow["status"], string>> = {
  running: "Checking the page.",
  done: "The check is done. The result is below.",
  failed: "The page was not checked.",
};

type Fixes = ReadonlyMap<string, PageFix>;

function Finding({ finding, fix }: Readonly<{ finding: PageFindingRow; fix: PageFix | undefined }>) {
  const look = SEVERITY_LOOK[finding.severity];
  return (
    <li className="flex flex-col gap-1 border-t px-4 py-3 first:border-t-0">
      <div className="flex flex-wrap items-center gap-2">
        <Text as="h3" variant="label" className="m-0">
          {finding.problem}
        </Text>
        <Badge tone={look.tone}>{look.text}</Badge>
      </div>
      <dl className="m-0 grid max-w-3xl grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-[96px_1fr]">
        {[
          { label: "What we saw", value: finding.evidence },
          { label: "What to do", value: finding.fix },
        ].map((row) => (
          <div key={row.label} className="contents">
            <Text as="dt" tone="secondary">
              {row.label}
            </Text>
            <Text as="dd" className="m-0 min-w-0 break-words">
              {row.value}
            </Text>
          </div>
        ))}
      </dl>
      <SendFix clientId={finding.clientId} findingId={finding.id} problem={finding.problem} sent={fix} />
    </li>
  );
}

function ReportCard({ report }: Readonly<{ report: NonNullable<PageAuditRow["report"]> }>) {
  return (
    <Card aria-labelledby="audit-limits">
      <CardHeader titleId="audit-limits" title="How it was checked" />
      <CardBody className="flex max-w-3xl flex-col gap-1">
        {measuredLines(report).map((line) => (
          <Text key={line} as="p" className="m-0">
            {line}
          </Text>
        ))}
        {report.notChecked.map((entry) => (
          <Text key={entry.area} as="p" className="m-0">
            {AREA_LABELS[entry.area]} was not checked. {entry.reason}
          </Text>
        ))}
        <Text as="p" tone="secondary" className="m-0">
          The page is read as it arrives, without running its scripts. Reviews, prices or forms that an app adds later
          can be missed, so look at the page before you act on a finding.
        </Text>
      </CardBody>
    </Card>
  );
}

type FindingsProps = Readonly<{ findings: readonly PageFindingRow[]; fixes: Fixes; partial: boolean }>;

function Findings({ findings, fixes, partial }: FindingsProps) {
  if (findings.length === 0 && partial) {
    return (
      <Card>
        <EmptyState title="Only part of the page was checked">
          The parts that could be read had no problems. The rest is listed below, so check it by hand.
        </EmptyState>
      </Card>
    );
  }
  if (findings.length === 0) {
    return (
      <Card>
        <EmptyState title="No problems found">
          The checks that ran found nothing to fix on this page. The funnel shows where visitors still leave.
        </EmptyState>
      </Card>
    );
  }
  return byArea(findings).map((group) => (
    <Card key={group.area} aria-labelledby={`area-${group.area}`}>
      <CardHeader titleId={`area-${group.area}`} title={AREA_LABELS[group.area]} />
      <ul className="m-0 list-none p-0">
        {group.findings.map((finding) => (
          <Finding key={finding.id} finding={finding} fix={fixes.get(finding.key)} />
        ))}
      </ul>
    </Card>
  ));
}

export default async function PageAuditPage({ params }: Readonly<PageProps<"/c/[client]/conversion/audits/[audit]">>) {
  const { client: slug, audit: id } = await params;
  const client = await requireClient(slug);
  const auditId = z.uuid().safeParse(id);
  if (!auditId.success) notFound();
  const stored = await pageAuditById(database(), { clientId: client.id, auditId: auditId.data, now: new Date() });
  if (stored === undefined) notFound();
  const { audit, findings } = stored;
  const fixes = await pageFixesFor(database(), {
    clientId: client.id,
    url: audit.url,
    keys: findings.map((finding) => finding.key),
  });
  const checked = `Checked ${checkedOn(audit.createdAt, client.timezone)}`;
  return (
    <PageFrame
      header={
        <PageHeader
          title="Page check"
          crumbs={[
            { label: client.name, href: `/c/${client.id}` },
            { label: "Landing pages", href: `/c/${client.id}/conversion` },
            { label: "Page checks", href: `/c/${client.id}/conversion/audits` },
          ]}
          meta={client.id === DEMO_CLIENT_SLUG ? `${checked} · Sample data` : checked}
        />
      }
    >
      <Text as="p" className="m-0 break-all">
        {pagePath(audit.url)}
      </Text>
      <output className="sr-only">{STATUS_TEXT[audit.status]}</output>
      {audit.status === "running" ? (
        <Card>
          <EmptyState title="Checking the page">This takes up to 20 seconds. The result appears here.</EmptyState>
          <LiveRefresh />
        </Card>
      ) : null}
      {audit.status === "failed" ? (
        <Card>
          <EmptyState title="The page was not checked">{audit.error}</EmptyState>
        </Card>
      ) : null}
      {audit.status === "done" ? (
        <Findings findings={findings} fixes={fixes} partial={partlyRead(audit.report)} />
      ) : null}
      {audit.report === null ? null : <ReportCard report={audit.report} />}
      {audit.status === "running" ? null : (
        <Card aria-labelledby="check-again">
          <CardHeader titleId="check-again" title="Check again" meta="After a change, or for another page" />
          <CardBody>
            <CheckPage key={audit.id} clientId={client.id} url={audit.url} />
          </CardBody>
        </Card>
      )}
    </PageFrame>
  );
}
