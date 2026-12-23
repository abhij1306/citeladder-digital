import { formatLocalDateTime, LIMITS } from "@citeladder/core";
import { leadImportHistory } from "@citeladder/db";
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
} from "@citeladder/ui";
import type { Metadata } from "next";
import { requireClientWith } from "@/lib/clients";
import { database } from "@/lib/db";
import { formatCount } from "@/lib/insights";
import { screenMeta } from "@/lib/screen-meta";
import { LeadForm } from "./lead-form";

export const metadata: Metadata = { title: "Import leads" };

export default async function ImportLeadsPage({ params }: Readonly<PageProps<"/c/[client]/leads/import">>) {
  const client = await requireClientWith((await params).client, "leads");
  const imports = await leadImportHistory(database(), client.id);
  return (
    <PageFrame
      header={
        <PageHeader
          title="Import leads"
          crumbs={[
            { label: client.name, href: `/c/${client.id}` },
            { label: "Leads", href: `/c/${client.id}/leads` },
          ]}
          meta={screenMeta(client.id)}
        />
      }
    >
      <Card aria-labelledby="import-form">
        <CardHeader titleId="import-form" title="CRM export" />
        <CardBody>
          <LeadForm clientId={client.id} />
        </CardBody>
      </Card>
      <Card aria-labelledby="import-history">
        <CardHeader
          titleId="import-history"
          title="Past imports"
          meta={
            imports.length === 0 ? undefined : `Last ${LIMITS.leadImportRows} at most · Times in ${client.timezone}`
          }
        />
        {imports.length === 0 ? (
          <EmptyState title="No imports yet">Each import is listed here with what it added and changed.</EmptyState>
        ) : (
          <CardFlush>
            <Table minWidth={800} label="Past lead imports">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead identity>Imported by</TableHead>
                  <TableHead>When</TableHead>
                  <TableHead>Result</TableHead>
                  <TableHead numeric>Rows</TableHead>
                  <TableHead numeric>Added</TableHead>
                  <TableHead numeric>Changed</TableHead>
                  <TableHead numeric>Rejected</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {imports.map((row) => (
                  <TableRow key={row.importId}>
                    <TableCell identity className="truncate" title={row.uploadedBy}>
                      {row.uploadedBy}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {formatLocalDateTime(row.uploadedAt, client.timezone)}
                    </TableCell>
                    <TableCell>
                      {row.state === "imported" ? (
                        <Badge tone="positive">Imported</Badge>
                      ) : (
                        <Badge tone="negative">Rejected</Badge>
                      )}
                    </TableCell>
                    <TableCell numeric>{formatCount(row.rowsRead)}</TableCell>
                    <TableCell numeric>{formatCount(row.leadsAdded)}</TableCell>
                    <TableCell numeric>{formatCount(row.leadsChanged)}</TableCell>
                    <TableCell numeric>{formatCount(row.rowsRejected)}</TableCell>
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
