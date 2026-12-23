import { DEMO_CLIENT_SLUG, localDate } from "@citeladder/core";
import { pageTestById } from "@citeladder/db";
import {
  Badge,
  Card,
  CardBody,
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
  Value,
} from "@citeladder/ui";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";
import { requireClient } from "@/lib/clients";
import { database } from "@/lib/db";
import { pageTestView, TEST_LOOK, type PageTestView } from "@/lib/page-tests";
import { CancelTest, DecideTest, EnterResults } from "./update-test";

export const metadata: Metadata = { title: "Page test" };

function ResultCard({ test }: Readonly<{ test: PageTestView }>) {
  const look = TEST_LOOK[test.state];
  return (
    <Card aria-labelledby="test-result">
      <CardHeader titleId="test-result" title="Result" actions={<Badge tone={look.tone}>{look.text}</Badge>} />
      <div className="flex max-w-3xl flex-col gap-1 px-4 pt-2">
        <Text as="p" className="m-0">
          {test.finding}
        </Text>
        {test.details.map((line) => (
          <Text key={line} as="p" tone="secondary" className="m-0">
            {line}
          </Text>
        ))}
      </div>
      <CardFlush>
        <Table minWidth={720} label="Both sides of the test">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>Side</TableHead>
              <TableHead identity>Page</TableHead>
              <TableHead>Days</TableHead>
              <TableHead numeric>Visits</TableHead>
              <TableHead numeric>Conversions</TableHead>
              <TableHead numeric>Rate</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {test.sides.map((side) => (
              <TableRow key={side.key}>
                <TableCell className="whitespace-nowrap">{side.label}</TableCell>
                <TableCell identity>
                  <span className="block truncate" title={side.page}>
                    {side.page}
                  </span>
                </TableCell>
                <TableCell className="whitespace-nowrap">{side.dates}</TableCell>
                <TableCell numeric>
                  <Value value={side.sessions} />
                </TableCell>
                <TableCell numeric>
                  <Value value={side.conversions} />
                </TableCell>
                <TableCell numeric>
                  <Value value={side.rate} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardFlush>
      {test.cautions.length === 0 ? null : (
        <div className="border-t px-4 py-3">
          <Text as="p" variant="label" className="m-0">
            Read this result with care
          </Text>
          <ul className="m-0 mt-1 flex max-w-3xl list-disc flex-col gap-1 pl-4">
            {test.cautions.map((caution) => (
              <Text as="li" key={caution} tone="secondary">
                {caution}
              </Text>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

function PlanCard({ test }: Readonly<{ test: PageTestView }>) {
  const rows = [
    { label: "We expect", value: test.hypothesis },
    { label: "What changes", value: test.change },
    { label: "Compared by", value: test.design },
    { label: "Goal", value: test.goal },
    { label: "Dates", value: test.dates },
    ...(test.decision === null ? [] : [{ label: "Decision", value: test.decision.label }]),
    ...(test.decision === null || test.decision.note === null
      ? []
      : [{ label: "What we learned", value: test.decision.note }]),
  ];
  return (
    <Card aria-labelledby="test-plan">
      <CardHeader titleId="test-plan" title="The test" />
      <CardBody>
        <dl className="m-0 grid max-w-3xl grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-[160px_1fr]">
          {rows.map((row) => (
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
      </CardBody>
    </Card>
  );
}

export default async function PageTestPage({ params }: Readonly<PageProps<"/c/[client]/conversion/tests/[test]">>) {
  const { client: slug, test: id } = await params;
  const client = await requireClient(slug);
  const testId = z.uuid().safeParse(id);
  if (!testId.success) notFound();
  const today = localDate(new Date(), client.timezone);
  const record = await pageTestById(database(), { clientId: client.id, testId: testId.data, today });
  if (record === undefined) notFound();
  const test = pageTestView(record);
  const ref = { clientId: client.id, testId: test.id };
  return (
    <PageFrame
      header={
        <PageHeader
          title="Page test"
          crumbs={[
            { label: client.name, href: `/c/${client.id}` },
            { label: "Landing pages", href: `/c/${client.id}/conversion` },
            { label: "Tests", href: `/c/${client.id}/conversion/tests` },
          ]}
          meta={client.id === DEMO_CLIENT_SLUG ? `${test.page} · Sample data` : test.page}
        />
      }
    >
      <PlanCard test={test} />
      <ResultCard test={test} />
      {test.can.enterResults ? <EnterResults {...ref} /> : null}
      {test.can.decide && test.decision === null ? <DecideTest {...ref} /> : null}
      {test.can.cancel ? <CancelTest {...ref} /> : null}
    </PageFrame>
  );
}
