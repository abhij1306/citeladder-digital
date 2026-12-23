"use client";

import type { AlertRecipientChange } from "@citeladder/core";
import {
  Badge,
  Button,
  Card,
  CardFlush,
  CardHeader,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTrigger,
  EmptyState,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Text,
} from "@citeladder/ui";
import { useOptimistic } from "react";
import { z } from "zod";
import type { RecipientView } from "@/lib/alerts";
import type { SendFailure } from "@/lib/send-json";
import { AddRecipient } from "./add-recipient";
import { ChangeNoticeLine } from "./change-notice";
import { useAlertChange } from "./use-alert-change";

const ADMINS_ONLY = "Only admins change who gets messages";

const queuedSchema = z.object({ queue: z.literal("queued") });

const testWarning = (answer: unknown) =>
  queuedSchema.safeParse(answer).success
    ? undefined
    : "The test is saved, but sending did not start. It goes out with the next hourly check, 08:50 to 21:50 IST.";

const testRefusal = (failure: SendFailure) =>
  failure.kind === "rejected" && failure.fields.includes("test")
    ? "A test was sent to this person less than a minute ago. Wait a minute, then send another."
    : undefined;

function LastMessage({ last }: Readonly<{ last: RecipientView["last"] }>) {
  if (last === null) return <Text tone="secondary">Nothing sent yet</Text>;
  return (
    <span className="flex min-w-0 flex-col gap-1 py-1">
      <span className="inline-flex items-center gap-2 whitespace-nowrap">
        <Badge tone={last.tone}>{last.word}</Badge>
        <Text className="tabular-nums">{last.when}</Text>
      </span>
      {last.note === null ? null : (
        <Text variant="caption" tone="secondary" className="whitespace-normal">
          {last.note}
        </Text>
      )}
    </span>
  );
}

function RemoveRecipient({
  row,
  disabled,
  remove,
}: Readonly<{ row: RecipientView; disabled: boolean; remove: () => void }>) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost" disabled={disabled} title={disabled ? ADMINS_ONLY : undefined}>
          Remove<span className="sr-only"> {row.address}</span>
        </Button>
      </DialogTrigger>
      <DialogContent
        title={`Remove ${row.address}?`}
        description="They get no more alerts or summaries for this client."
      >
        <div className="flex justify-end gap-2">
          <DialogClose asChild>
            <Button variant="ghost">Cancel</Button>
          </DialogClose>
          <DialogClose asChild>
            <Button variant="primary" onClick={remove}>
              Remove
            </Button>
          </DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export type RecipientsCardProps = {
  readonly clientId: string;
  readonly recipients: readonly RecipientView[];
  readonly admin: boolean;
};

export function RecipientsCard({ clientId, recipients, admin }: Readonly<RecipientsCardProps>) {
  const { notice, pending, change } = useAlertChange();
  const [shown, showChange] = useOptimistic(recipients, (rows, next: AlertRecipientChange & { readonly id: string }) =>
    rows.map((row) => (row.id === next.id ? { ...row, ...next } : row)),
  );
  const base = `/api/c/${clientId}/alert-recipients`;

  const choose = (row: RecipientView, next: AlertRecipientChange) =>
    change({
      url: `${base}/${row.id}`,
      method: "PATCH",
      body: next,
      done: `Saved what ${row.address} gets.`,
      show: () => showChange({ id: row.id, ...next }),
    });
  const sendTest = (row: RecipientView) =>
    change({
      url: `${base}/${row.id}/test`,
      method: "POST",
      body: {},
      done: `Test queued for ${row.address}. Reload in a minute to see whether it was sent.`,
      warning: testWarning,
      refusal: testRefusal,
    });
  const remove = (row: RecipientView) =>
    change({ url: `${base}/${row.id}`, method: "DELETE", body: {}, done: `${row.address} removed.` });

  return (
    <Card aria-labelledby="recipients-title">
      <CardHeader
        titleId="recipients-title"
        title="Who gets messages"
        meta="Alerts as they are raised, the summary at 09:00 IST"
        actions={<AddRecipient clientId={clientId} allowed={admin} />}
      />
      <ChangeNoticeLine notice={notice} />
      {shown.length === 0 ? (
        <EmptyState title="Nobody gets messages yet">
          Alerts still show on this page. Add a team member to send them by email or WhatsApp too.
        </EmptyState>
      ) : (
        <CardFlush>
          <Table minWidth={860} label="People list">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead identity>Person</TableHead>
                <TableHead>Alerts</TableHead>
                <TableHead>Daily summary</TableHead>
                <TableHead>Last message</TableHead>
                <TableHead>
                  <span className="sr-only">Test or remove</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((row) => (
                <TableRow key={row.id}>
                  <TableCell identity>
                    <span className="flex min-w-0 items-baseline gap-2">
                      <Text variant="label" className="min-w-0 truncate" title={row.address}>
                        {row.address}
                      </Text>
                      <Text tone="secondary">{row.channel}</Text>
                      {row.alerts || row.dailySummary ? null : <Badge tone="neutral">Paused</Badge>}
                    </span>
                  </TableCell>
                  <TableCell>
                    <Switch
                      aria-label={`Alerts for ${row.address}`}
                      title={admin ? undefined : ADMINS_ONLY}
                      checked={row.alerts}
                      disabled={!admin || pending}
                      onCheckedChange={(alerts) => choose(row, { alerts, dailySummary: row.dailySummary })}
                    />
                  </TableCell>
                  <TableCell>
                    <Switch
                      aria-label={`Daily summary for ${row.address}`}
                      title={admin ? undefined : ADMINS_ONLY}
                      checked={row.dailySummary}
                      disabled={!admin || pending}
                      onCheckedChange={(dailySummary) => choose(row, { alerts: row.alerts, dailySummary })}
                    />
                  </TableCell>
                  <TableCell className="max-w-[280px]">
                    <LastMessage last={row.last} />
                  </TableCell>
                  <TableCell>
                    <span className="flex justify-end gap-2">
                      <Button
                        size="sm"
                        disabled={!admin || pending}
                        title={admin ? undefined : ADMINS_ONLY}
                        onClick={() => sendTest(row)}
                      >
                        Send test<span className="sr-only"> to {row.address}</span>
                      </Button>
                      <RemoveRecipient row={row} disabled={!admin || pending} remove={() => remove(row)} />
                    </span>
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
