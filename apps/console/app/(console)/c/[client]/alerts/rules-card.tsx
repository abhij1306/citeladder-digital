"use client";

import type { AlertRule, AlertThreshold } from "@citeladder/core";
import {
  Button,
  Card,
  CardFlush,
  CardHeader,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTrigger,
  Field,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Text,
} from "@citeladder/ui";
import { useOptimistic, useState, type FormEvent } from "react";
import { limitText } from "@/lib/alert-words";
import type { AlertRuleView } from "@/lib/alerts";
import { ChangeNoticeLine } from "./change-notice";
import { useAlertChange } from "./use-alert-change";

const ADMINS_ONLY = "Only admins change alert rules";
const LIMIT_LABEL: Readonly<Record<AlertThreshold["unit"], string>> = {
  percent: "Alert from this change, in percent",
  days: "Alert below this many days",
};

type LimitDialogProps = {
  readonly label: string;
  readonly limit: NonNullable<AlertRuleView["limit"]>;
  readonly disabled: boolean;
  readonly save: (value: number) => void;
};

function LimitDialog({ label, limit, disabled, save }: Readonly<LimitDialogProps>) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const { min, max, unit } = limit.range;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const typed = Number(new FormData(event.currentTarget).get("limit"));
    if (!Number.isInteger(typed) || typed < min || typed > max) {
      setError(`Enter a whole number from ${min} to ${max}.`);
      event.currentTarget.querySelector<HTMLInputElement>('[name="limit"]')?.focus();
      return;
    }
    setOpen(false);
    save(typed);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setError(undefined);
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" disabled={disabled} title={disabled ? ADMINS_ONLY : undefined}>
          {limitText(limit.value, unit)}
          <span className="sr-only">, change the limit for {label}</span>
        </Button>
      </DialogTrigger>
      <DialogContent title={label} description="Applies to this client only.">
        <form noValidate onSubmit={submit} className="m-0 flex flex-col gap-4">
          <Field
            id="rule-limit"
            name="limit"
            label={LIMIT_LABEL[unit]}
            help={`From ${min} to ${max}. It starts at ${limit.range.initial}.`}
            inputMode="numeric"
            autoComplete="off"
            defaultValue={limit.value}
            error={error}
          />
          <div className="flex justify-end gap-2">
            <DialogClose asChild>
              <Button variant="ghost">Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary">
              Save limit
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type RuleChange = { readonly rule: AlertRule; readonly enabled: boolean; readonly value: number | null };

function changedRule(row: AlertRuleView, next: RuleChange): AlertRuleView {
  const limit = row.limit === null ? null : { ...row.limit, value: next.value ?? row.limit.value };
  return { ...row, enabled: next.enabled, limit };
}

export type RulesCardProps = {
  readonly clientId: string;
  readonly rules: readonly AlertRuleView[];
  readonly admin: boolean;
};

export function RulesCard({ clientId, rules, admin }: Readonly<RulesCardProps>) {
  const { notice, pending, change } = useAlertChange();
  const [shown, showChange] = useOptimistic(rules, (rows, next: RuleChange) =>
    rows.map((row) => (row.rule === next.rule ? changedRule(row, next) : row)),
  );
  const save = (next: RuleChange, done: string) =>
    change({
      url: `/api/c/${clientId}/alert-rules/${next.rule}`,
      method: "PATCH",
      body: { enabled: next.enabled, threshold: next.value },
      done,
      show: () => showChange(next),
    });
  return (
    <Card aria-labelledby="rules-title">
      <CardHeader titleId="rules-title" title="What raises an alert" meta="Checked hourly, 08:50 to 21:50 IST" />
      <ChangeNoticeLine notice={notice} />
      <CardFlush>
        <Table minWidth={720} label="Alert rules">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="min-w-[200px]">Alert</TableHead>
              <TableHead identity>Compares</TableHead>
              <TableHead>Limit</TableHead>
              <TableHead>On</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((row) => (
              <TableRow key={row.rule}>
                <TableCell className="whitespace-nowrap">
                  <Text variant="label">{row.label}</Text>
                </TableCell>
                <TableCell identity className="py-2 whitespace-normal">
                  <Text tone="secondary">{row.description}</Text>
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  {row.limit === null ? (
                    <Text tone="secondary">No limit</Text>
                  ) : (
                    <LimitDialog
                      label={row.label}
                      limit={row.limit}
                      disabled={!admin || pending}
                      save={(value) =>
                        save({ rule: row.rule, enabled: row.enabled, value }, `Limit saved for ${row.label}.`)
                      }
                    />
                  )}
                </TableCell>
                <TableCell>
                  <Switch
                    aria-label={row.label}
                    title={admin ? undefined : ADMINS_ONLY}
                    checked={row.enabled}
                    disabled={!admin || pending}
                    onCheckedChange={(enabled) =>
                      save(
                        { rule: row.rule, enabled, value: row.limit?.value ?? null },
                        enabled ? `${row.label} is on.` : `${row.label} is off. It raises no alerts.`,
                      )
                    }
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardFlush>
    </Card>
  );
}
