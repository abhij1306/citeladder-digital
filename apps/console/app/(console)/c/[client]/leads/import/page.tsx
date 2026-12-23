import { formatLocalDateTime, LIMITS } from "@citeladder/core";
import { hasCrmLeads, leadFormSetup, leadImportHistory } from "@citeladder/db";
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
  Text,
} from "@citeladder/ui";
import type { Metadata } from "next";
import { requireUser } from "@/lib/auth/viewer";
import { requireClientWith } from "@/lib/clients";
import { database } from "@/lib/db";
import { formatCount } from "@/lib/insights";
import { leadFormStatus } from "@/lib/lead-forms";
import { screenMeta } from "@/lib/screen-meta";
import { LeadForm } from "./lead-form";
import { LeadFormsCard } from "./lead-forms-card";

export const metadata: Metadata = { title: "Import leads" };

export default async function ImportLeadsPage({ params }: Readonly<PageProps<"/c/[client]/leads/import">>) {
  const client = await requireClientWith((await params).client, "leads");
  const [imports, fromCrm, forms, viewer] = await Promise.all([
    leadImportHistory(database(), client.id),
    hasCrmLeads(database(), client.id),
    leadFormSetup(database(), client.id),
    requireUser(),
  ]);
  return (
    <PageFrame
      header={
        <PageHeader
          title="Import leads"
          crumbs={[
            { label: client.name, href: `/c/${client.id}` },
            { label: "Leads", href: `/c/${client.id}/leads` },
          ]}
          meta={screenMeta(client)}
        />
      }
    >
      <Card aria-labelledby="import-form">
        <CardHeader titleId="import-form" title="CRM export" />
        <CardBody>
          {fromCrm ? (
            <Text as="p" className="mt-0 mb-4">
              This client already has leads from Twenty. Import only leads that are not in Twenty: the same lead in both
              counts twice.
            </Text>
          ) : null}
          <LeadForm clientId={client.id} />
        </CardBody>
      </Card>
      <LeadFormsCard
        clientId={client.id}
        enabled={forms.sync !== null}
        canToggle={viewer.user.role === "admin"}
        status={leadFormStatus(forms, client.timezone)}
      />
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
