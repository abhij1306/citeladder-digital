import { addDays, DEMO_CLIENT_SLUG, localDate } from "@citeladder/core";
import { listPageTests } from "@citeladder/db";
import {
  Badge,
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
  Value,
} from "@citeladder/ui";
import type { Metadata } from "next";
import { requireClient } from "@/lib/clients";
import { database } from "@/lib/db";
import { pageTestView, TEST_LOOK, type PageTestView } from "@/lib/page-tests";
import { SectionNav } from "../section-nav";
import { NewTestDialog } from "./new-test";

export const metadata: Metadata = { title: "Page tests" };

function TestRows({ clientId, tests }: Readonly<{ clientId: string; tests: readonly PageTestView[] }>) {
  return (
    <Table minWidth={880} label="Page test list">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead identity>What we expect</TableHead>
          <TableHead>Page</TableHead>
          <TableHead>Dates</TableHead>
          <TableHead>Result</TableHead>
          <TableHead>Decision</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {tests.map((test) => (
          <TableRow key={test.id}>
            <TableCell identity className="py-2">
              <TableRowLink href={`/c/${clientId}/conversion/tests/${test.id}`}>{test.hypothesis}</TableRowLink>
              <Text as="span" variant="caption" tone="secondary" className="block truncate">
                {test.design} · {test.goal}
              </Text>
            </TableCell>
            <TableCell>
              <span className="block max-w-64 truncate" title={test.page}>
                {test.page}
              </span>
            </TableCell>
            <TableCell className="whitespace-nowrap">{test.dates}</TableCell>
            <TableCell>
              <Badge tone={TEST_LOOK[test.state].tone}>{TEST_LOOK[test.state].text}</Badge>
            </TableCell>
            <TableCell className="whitespace-nowrap">
              <Value value={test.decided} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export default async function PageTestsPage({ params }: Readonly<PageProps<"/c/[client]/conversion/tests">>) {
  const client = await requireClient((await params).client);
  const today = localDate(new Date(), client.timezone);
  const records = await listPageTests(database(), { clientId: client.id, today });
  const tests = records.map(pageTestView);
  const add = (
    <NewTestDialog
      clientId={client.id}
      goal={client.businessModel === "lead_gen" ? "generate_lead" : "purchase"}
      dates={{ from: addDays(today, 1), to: addDays(today, 14) }}
    />
  );
  return (
    <PageFrame
      header={
        <PageHeader
          title="Page tests"
          crumbs={[
            { label: client.name, href: `/c/${client.id}` },
            { label: "Landing pages", href: `/c/${client.id}/conversion` },
          ]}
          meta={client.id === DEMO_CLIENT_SLUG ? "Sample data" : undefined}
          actions={tests.length === 0 ? undefined : add}
        />
      }
    >
      <SectionNav clientId={client.id} current="tests" />
      <Card {...(tests.length === 0 ? {} : { "aria-labelledby": "page-tests" })}>
        {tests.length === 0 ? (
          <EmptyState title="No page tests yet" action={add}>
            Write down what you expect a page change to do before you make it. The result is read after the last day,
            with how sure it is.
          </EmptyState>
        ) : (
          <>
            <CardHeader titleId="page-tests" title="Test log" meta="Newest first" />
            <CardFlush>
              <TestRows clientId={client.id} tests={tests} />
            </CardFlush>
          </>
        )}
      </Card>
    </PageFrame>
  );
}
