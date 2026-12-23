import { DEMO_CLIENT_SLUG } from "@citeladder/core";
import { listClientSites, listPageAudits, type PageAuditSummary } from "@citeladder/db";
import {
  Badge,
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
  TableRowLink,
  Text,
} from "@citeladder/ui";
import type { Metadata } from "next";
import { requireClient } from "@/lib/clients";
import { database } from "@/lib/db";
import { auditLook, checkedOn, pagePath } from "@/lib/page-audits";
import { SectionNav } from "../section-nav";
import { CheckPage, RemoveSite } from "./check-page";

export const metadata: Metadata = { title: "Page checks" };

type RowsProps = Readonly<{ clientId: string; timeZone: string; audits: readonly PageAuditSummary[] }>;

function AuditRows({ clientId, timeZone, audits }: RowsProps) {
  return (
    <Table minWidth={720} label="Checked page list">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead identity>Page</TableHead>
          <TableHead>Checked</TableHead>
          <TableHead>Result</TableHead>
          <TableHead numeric>Problems</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {audits.map(({ audit, counts }) => {
          const look = auditLook(audit, counts);
          return (
            <TableRow key={audit.id}>
              <TableCell identity className="py-2">
                <TableRowLink href={`/c/${clientId}/conversion/audits/${audit.id}`}>{pagePath(audit.url)}</TableRowLink>
                <Text as="span" variant="caption" tone="secondary" className="block truncate">
                  {new URL(audit.url).hostname}
                </Text>
              </TableCell>
              <TableCell className="whitespace-nowrap">{checkedOn(audit.createdAt, timeZone)}</TableCell>
              <TableCell>
                <Badge tone={look.tone}>{look.text}</Badge>
              </TableCell>
              <TableCell numeric>
                {audit.status === "done" ? counts.high + counts.medium + counts.low : "Not checked"}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

function SitesCard({ clientId, sites }: Readonly<{ clientId: string; sites: readonly string[] }>) {
  return (
    <Card aria-labelledby="client-sites">
      <CardHeader titleId="client-sites" title="This client's sites" meta="Only pages on these sites can be checked" />
      <CardBody>
        <ul className="m-0 flex max-w-xl list-none flex-col p-0">
          {sites.map((host) => (
            <li key={host} className="flex min-h-9 items-center justify-between gap-3">
              <Text className="truncate">{host}</Text>
              <RemoveSite clientId={clientId} host={host} />
            </li>
          ))}
        </ul>
      </CardBody>
    </Card>
  );
}

export default async function PageAuditsPage({ params }: Readonly<PageProps<"/c/[client]/conversion/audits">>) {
  const client = await requireClient((await params).client);
  const db = database();
  const [audits, sites] = await Promise.all([
    listPageAudits(db, { clientId: client.id, now: new Date() }),
    listClientSites(db, client.id),
  ]);
  return (
    <PageFrame
      header={
        <PageHeader
          title="Page checks"
          crumbs={[
            { label: client.name, href: `/c/${client.id}` },
            { label: "Landing pages", href: `/c/${client.id}/conversion` },
          ]}
          meta={client.id === DEMO_CLIENT_SLUG ? "Sample data" : undefined}
        />
      }
    >
      <SectionNav clientId={client.id} current="audits" />
      <Card aria-labelledby="check-page">
        <CardHeader titleId="check-page" title="Check a page" />
        <CardBody>
          <CheckPage clientId={client.id} />
        </CardBody>
      </Card>
      <Card {...(audits.length === 0 ? {} : { "aria-labelledby": "page-audits" })}>
        {audits.length === 0 ? (
          <EmptyState title="No pages checked yet">
            Start with the page most of your ads lead to. You get its problems with message, trust, speed, phone layout
            and forms, what was seen on the page, and what to change.
          </EmptyState>
        ) : (
          <>
            <CardHeader titleId="page-audits" title="Checked pages" meta="Newest first" />
            <CardFlush>
              <AuditRows clientId={client.id} timeZone={client.timezone} audits={audits} />
            </CardFlush>
          </>
        )}
      </Card>
      {sites.length === 0 ? null : <SitesCard clientId={client.id} sites={sites} />}
    </PageFrame>
  );
}
