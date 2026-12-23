import {
  Badge,
  Card,
  CardBody,
  CardFlush,
  CardHeader,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Text,
  Value,
} from "@citeladder/ui";
import type { WorkRow, WorksView } from "@/lib/creative-scores";

function Row({ row }: Readonly<{ row: WorkRow }>) {
  return (
    <TableRow>
      <TableCell identity>
        <span className="flex min-w-0 flex-col">
          <span className="truncate">{row.name}</span>
          <Text variant="caption" tone="secondary">
            {row.kind}
          </Text>
        </span>
      </TableCell>
      <TableCell numeric>
        <span className="flex flex-col items-end">
          <span>{row.score}</span>
          {row.range === null ? null : (
            <Text variant="caption" tone="secondary" className="whitespace-nowrap">
              {row.range}
            </Text>
          )}
        </span>
      </TableCell>
      <TableCell>
        <Badge tone={row.verdict.tone}>{row.verdict.word}</Badge>
      </TableCell>
      <TableCell numeric>{row.ads}</TableCell>
      <TableCell numeric>
        <Value value={row.results} />
      </TableCell>
      <TableCell numeric>
        <Value value={row.cost} />
      </TableCell>
      <TableCell numeric>
        <Value value={row.otherCost} />
      </TableCell>
    </TableRow>
  );
}

export function WhatWorks({ view }: Readonly<{ view: WorksView }>) {
  return (
    <Card aria-labelledby="what-works">
      <CardHeader titleId="what-works" title="What works for this client" meta={view.meta} />
      <CardFlush>
        <Table minWidth={860} label="Scores by format, angle and offer">
          <TableHeader>
            <tr>
              <TableHead identity>Format, angle or offer</TableHead>
              <TableHead numeric>Score</TableHead>
              <TableHead>Result</TableHead>
              <TableHead numeric>Ads with vs without</TableHead>
              <TableHead numeric>{view.resultName}</TableHead>
              <TableHead numeric>{view.costName}</TableHead>
              <TableHead numeric>Other ads, same campaigns</TableHead>
            </tr>
          </TableHeader>
          <TableBody>
            {view.rows.map((row) => (
              <Row key={row.key} row={row} />
            ))}
          </TableBody>
        </Table>
      </CardFlush>
      <CardBody>
        <details>
          <summary className="cursor-pointer text-sm leading-5 text-foreground">How scores work</summary>
          <div className="flex max-w-prose flex-col gap-2 pt-2">
            {view.notes.map((note) => (
              <Text key={note} as="p" tone="secondary" className="m-0">
                {note}
              </Text>
            ))}
          </div>
        </details>
      </CardBody>
    </Card>
  );
}
