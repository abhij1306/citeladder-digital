import { addDays, LIMITS, localDate, zonedMidnight } from "@citeladder/core";
import { actionDetail, draftChoices, editableFields, type ActionDetail } from "@citeladder/db";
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
import {
  briefOf,
  doneAllowed,
  evidenceFloor,
  evidenceMinWidth,
  evidenceTables,
  executorNote,
  formatWhen,
  measureRows,
  PRIORITY_LOOK,
  proposedRows,
  findingLabel,
  raiserPhrase,
  STATUS_LOOK,
  timeline,
  type Row,
} from "@/lib/actions";
import { requireClient } from "@/lib/clients";
import { database } from "@/lib/db";
import { screenMeta } from "@/lib/screen-meta";
import { NewDraft } from "../../creatives/new-draft";
import { MarkDone, ReviewDecision, type EditableAmount } from "./decision";

export const metadata: Metadata = { title: "Action" };

const AMOUNT_LABELS: Readonly<Record<EditableAmount["field"], string>> = {
  amount_paise_month: "Amount to move a month (₹)",
  target_paise: "New price (₹)",
  change_pct: "Bid change (%)",
};

function amountsOf(detail: ActionDetail): EditableAmount[] {
  const values = new Map<string, unknown>(Object.entries(detail.proposal));
  return editableFields(detail.proposal).flatMap((field) => {
    const value = values.get(field);
    return typeof value === "number" ? [{ field, label: AMOUNT_LABELS[field], value }] : [];
  });
}

function Rows({ rows }: Readonly<{ rows: readonly Row[] }>) {
  return (
    <dl className="m-0 flex flex-col gap-2">
      {rows.map((row) => (
        <div key={row.label} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
          <Text as="dt" tone="secondary" className="max-w-full [overflow-wrap:anywhere]">
            {row.label}
          </Text>
          <Text as="dd" className="m-0 ml-auto max-w-full text-right tabular-nums [overflow-wrap:anywhere]">
            <Value value={row.value} />
          </Text>
        </div>
      ))}
    </dl>
  );
}

function FindingCard({ detail, timeZone }: Readonly<{ detail: ActionDetail; timeZone: string }>) {
  const priority = PRIORITY_LOOK[detail.priority];
  const label = findingLabel(detail);
  return (
    <section aria-label={label} className="flex min-w-0 flex-col gap-2 rounded-lg bg-accent-soft px-4 py-3">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="font-mono text-xs leading-4 font-medium">{label}</span>
        <Badge tone={priority.tone}>{priority.word}</Badge>
        <Text variant="caption" className="min-w-0 truncate">
          {`${raiserPhrase(detail)} · ${formatWhen(detail.createdAt, timeZone)}`}
        </Text>
      </div>
      <Text as="p" className="m-0 [text-wrap:pretty]">
        {detail.finding}
      </Text>
    </section>
  );
}

function EvidenceCard({ detail }: Readonly<{ detail: ActionDetail }>) {
  const tables = evidenceTables(detail.evidence);
  return (
    <Card aria-labelledby="action-evidence">
      <CardHeader titleId="action-evidence" title="Evidence" />
      <CardFlush className="flex flex-col">
        {tables.map((table) => (
          <div key={table.key} className="min-w-0">
            {table.columns.length === 0 ? null : (
              <Table minWidth={evidenceMinWidth(table.columns)} label={`Evidence: ${table.source}`}>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    {table.columns.map((column, index) => (
                      <TableHead
                        key={column.key}
                        identity={index === 0}
                        numeric={index > 0 && column.numeric}
                        className={index === 0 ? undefined : "leading-4 whitespace-normal"}
                        style={index === 0 ? undefined : { minWidth: evidenceFloor(column, index) }}
                      >
                        {index === 0 ? (
                          column.label
                        ) : (
                          <span className="line-clamp-2 [text-wrap:balance]" title={column.label}>
                            {column.label}
                          </span>
                        )}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {table.rows.map((cells, row) => (
                    <TableRow key={`${table.key}-${row}`}>
                      {cells.map((cell, index) => (
                        <TableCell
                          key={table.columns[index]?.key}
                          identity={index === 0}
                          numeric={index > 0 && table.columns[index]?.numeric === true}
                        >
                          {index === 0 && cell.kind === "shown" ? (
                            <span className="block truncate" title={cell.text}>
                              {cell.text}
                            </span>
                          ) : (
                            <Value value={cell} />
                          )}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            <Text as="p" variant="caption" tone="secondary" className="m-0 px-4 py-3">
              {`Source: ${table.source}`}
            </Text>
          </div>
        ))}
      </CardFlush>
    </Card>
  );
}

function ReasoningCard({ detail }: Readonly<{ detail: ActionDetail }>) {
  const brief = briefOf(detail.proposal);
  return (
    <Card aria-labelledby="action-reasoning">
      <CardHeader titleId="action-reasoning" title="Why the agent thinks so" />
      <CardBody className="flex flex-col gap-3">
        <ol className="m-0 flex list-decimal flex-col gap-1 pl-5">
          {detail.reasoning.map((line, index) => (
            <Text as="li" key={`${index}-${line}`}>
              {line}
            </Text>
          ))}
        </ol>
        {brief === undefined ? null : (
          <Text as="p" className="m-0 [text-wrap:pretty]">
            {brief}
          </Text>
        )}
      </CardBody>
    </Card>
  );
}

function TimelineCard({ detail, timeZone }: Readonly<{ detail: ActionDetail; timeZone: string }>) {
  return (
    <Card aria-labelledby="action-timeline">
      <CardHeader titleId="action-timeline" title="Timeline" meta="Newest first" />
      <CardBody>
        <ol className="m-0 flex list-none flex-col gap-3 p-0">
          {timeline(detail, timeZone).map((item) => (
            <li key={item.id} className="flex min-w-0 flex-col gap-1 border-l-2 border-border pl-3">
              <Text variant="label">{item.title}</Text>
              {item.detail === undefined ? null : (
                <Text as="p" className="m-0 [overflow-wrap:anywhere]">
                  {item.detail}
                </Text>
              )}
              <Text variant="caption" tone="secondary">{`${item.by} · ${item.when}`}</Text>
            </li>
          ))}
        </ol>
      </CardBody>
    </Card>
  );
}

const executedSchema = z.object({ type: z.literal("executed"), at: z.date() });

function measuringUntil(detail: ActionDetail, timeZone: string): string {
  const executed = detail.events.map((event) => executedSchema.safeParse(event)).find((parsed) => parsed.success);
  if (executed?.data === undefined) return "Measuring.";
  const day = addDays(localDate(executed.data.at, timeZone), detail.measurement.window_days);
  const end = zonedMidnight(day, timeZone);
  return `Measuring until ${formatWhen(end, timeZone)}.`;
}

function statusLine(detail: ActionDetail, timeZone: string): string {
  switch (detail.status) {
    case "to_review":
      return "Waiting for a decision.";
    case "approved":
      return "Approved. Waiting to be applied.";
    case "executing":
      return doneAllowed(detail) ? "Waiting for the change to be made." : "Being applied.";
    case "measuring":
      return measuringUntil(detail, timeZone);
    case "verified":
      return "Measured with a gain. See the timeline.";
    case "no_effect":
      return "Measured without a clear gain.";
    case "declined":
      return "Declined. The reason is on the timeline.";
    case "failed":
      return "Stopped before it was fully applied. See the timeline.";
    default: {
      const unreachable: never = detail.status;
      return unreachable;
    }
  }
}

function DecisionCard({ detail, timeZone }: Readonly<{ detail: ActionDetail; timeZone: string }>) {
  const status = STATUS_LOOK[detail.status];
  const help = (
    <Text as="p" variant="caption" tone="secondary" className="m-0">
      {executorNote(detail.proposal)}
    </Text>
  );
  return (
    <Card aria-labelledby="action-decision">
      <CardHeader
        titleId="action-decision"
        title="Decision"
        actions={<Badge tone={status.tone}>{status.word}</Badge>}
      />
      <CardBody className="flex flex-col gap-3">
        {detail.status === "to_review" ? (
          <ReviewDecision actionId={detail.id} amounts={amountsOf(detail)} help={help} />
        ) : (
          <>
            <Text as="p" className="m-0">
              {statusLine(detail, timeZone)}
            </Text>
            {doneAllowed(detail) ? <MarkDone actionId={detail.id} /> : null}
            {help}
          </>
        )}
      </CardBody>
    </Card>
  );
}

export default async function ActionDetailPage({ params }: Readonly<PageProps<"/c/[client]/actions/[id]">>) {
  const { client: slug, id } = await params;
  const client = await requireClient(slug);
  const parsedId = z.uuid().safeParse(id);
  const detail = parsedId.success
    ? await actionDetail(database(), { clientId: client.id, actionId: parsedId.data })
    : null;
  if (detail === null) notFound();
  const timeZone = client.timezone;
  const choices = detail.proposal.type === "creative_brief" ? await draftChoices(database(), client.id) : null;
  const newDraft =
    detail.proposal.type === "creative_brief" && choices !== null && choices.campaigns.length > 0 ? (
      <NewDraft
        clientId={client.id}
        campaigns={choices.campaigns}
        products={choices.products}
        brief={detail.proposal.brief}
        briefActionId={detail.id}
      />
    ) : null;
  return (
    <PageFrame
      width="reading"
      header={
        <PageHeader
          title={detail.title.slice(0, LIMITS.actionTitleChars)}
          crumbs={[
            { label: client.name, href: `/c/${client.id}` },
            { label: "Actions", href: `/c/${client.id}/actions` },
          ]}
          meta={screenMeta(client.id)}
        />
      }
    >
      <FindingCard detail={detail} timeZone={timeZone} />
      <EvidenceCard detail={detail} />
      <div className="grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-4 xl:col-span-2">
          <ReasoningCard detail={detail} />
          <TimelineCard detail={detail} timeZone={timeZone} />
        </div>
        <aside aria-label="Change and decision" className="flex min-w-0 flex-col gap-4">
          <Card aria-labelledby="action-change">
            <CardHeader titleId="action-change" title="Proposed change" actions={newDraft ?? undefined} />
            <CardBody>
              <Rows rows={proposedRows(detail)} />
            </CardBody>
          </Card>
          <Card aria-labelledby="action-measure">
            <CardHeader titleId="action-measure" title="How we will measure it" />
            <CardBody>
              <Rows rows={measureRows(detail.measurement)} />
            </CardBody>
          </Card>
          <DecisionCard detail={detail} timeZone={timeZone} />
        </aside>
      </div>
    </PageFrame>
  );
}
