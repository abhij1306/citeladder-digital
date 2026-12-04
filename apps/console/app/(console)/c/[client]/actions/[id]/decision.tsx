"use client";

import {
  Button,
  Choice,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTrigger,
  Field,
  Text,
  TextAreaField,
} from "@citeladder/ui";
import { LIMITS } from "@citeladder/core";
import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { DECLINE_REASONS } from "@/lib/decline-reasons";
import { failureText, sendJson, type SendResult } from "@/lib/send-json";

export type EditableAmount = {
  readonly field: "amount_paise_month" | "target_paise" | "change_pct";
  readonly label: string;
  readonly value: number;
};

type Send = (verb: "approve" | "decline" | "done", body: object) => Promise<string | null>;

function useSend(actionId: string): Send {
  const router = useRouter();
  return async (verb, body) => {
    const result: SendResult = await sendJson({ url: `/api/actions/${actionId}/${verb}`, method: "POST", body });
    if (result.kind !== "ok") return failureText(result);
    router.refresh();
    return null;
  };
}

function Problem({ text }: Readonly<{ text: string | null }>) {
  return text === null ? null : (
    <Text as="p" role="alert" className="m-0 text-negative">
      {text}
    </Text>
  );
}

const HELP: Readonly<Record<EditableAmount["field"], string>> = {
  amount_paise_month: "Enter an amount above ₹0.",
  target_paise: "Enter a price above ₹0.",
  change_pct: `Enter a change from ${LIMITS.bidChangePctMin}% to ${LIMITS.bidChangePctMax}%, other than 0.`,
};

function accepted(amount: EditableAmount, value: number): boolean {
  if (!Number.isFinite(value)) return false;
  if (amount.field !== "change_pct") return value > 0;
  return value !== 0 && value >= LIMITS.bidChangePctMin && value <= LIMITS.bidChangePctMax;
}

function inUnits(amount: EditableAmount): number {
  return amount.field === "change_pct" ? amount.value : amount.value / 100;
}

function EditAmounts({
  amounts,
  note,
  send,
}: Readonly<{ amounts: readonly EditableAmount[]; note: string; send: Send }>) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [invalid, setInvalid] = useState<readonly string[]>([]);
  const [problem, setProblem] = useState<string | null>(null);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const values = amounts.map((amount) => ({ amount, value: Number(form.get(amount.field)) }));
    const bad = values.filter(({ amount, value }) => !accepted(amount, value)).map(({ amount }) => amount.field);
    setInvalid(bad);
    if (bad.length > 0) {
      event.currentTarget.querySelector<HTMLInputElement>(`[name="${bad[0]}"]`)?.focus();
      return;
    }
    const edits = Object.fromEntries(
      values.map(({ amount, value }) => [
        amount.field,
        amount.field === "change_pct" ? value : Math.round(value * 100),
      ]),
    );
    setBusy(true);
    const failed = await send("approve", { note, edits });
    setBusy(false);
    setProblem(failed);
    if (failed === null) setOpen(false);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => setOpen(busy ? open : next)}>
      <DialogTrigger asChild>
        <Button>Edit amounts</Button>
      </DialogTrigger>
      <DialogContent title="Edit amounts" description="The Action is approved with the amounts you set.">
        <form noValidate onSubmit={submit} className="m-0 flex flex-col gap-4">
          {amounts.map((amount) => (
            <Field
              key={amount.field}
              id={`edit-${amount.field}`}
              name={amount.field}
              label={amount.label}
              type="number"
              inputMode="decimal"
              defaultValue={inUnits(amount)}
              onChange={() => setInvalid((current) => current.filter((field) => field !== amount.field))}
              error={invalid.includes(amount.field) ? HELP[amount.field] : undefined}
            />
          ))}
          <Problem text={problem} />
          <div className="flex justify-end gap-2">
            <DialogClose asChild>
              <Button variant="ghost" disabled={busy}>
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" variant="primary" disabled={busy}>
              Approve with these amounts
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Decline({ send }: Readonly<{ send: Send }>) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
  const [errors, setErrors] = useState<{ reason?: string | undefined; note?: string | undefined }>({});
  const [problem, setProblem] = useState<string | null>(null);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const raw = new FormData(form).get("note");
    const note = typeof raw === "string" ? raw.trim() : "";
    const next = {
      ...(reason === null ? { reason: "Choose a reason." } : {}),
      ...(reason === "Other" && note === "" ? { note: "Say why, so the check can learn from it." } : {}),
    };
    setErrors(next);
    if (next.reason !== undefined) {
      form.querySelector<HTMLInputElement>('[name="reason"]')?.focus();
      return;
    }
    if (next.note !== undefined) {
      form.querySelector<HTMLTextAreaElement>('[name="note"]')?.focus();
      return;
    }
    setBusy(true);
    const failed = await send("decline", { reason, ...(note === "" ? {} : { note }) });
    setBusy(false);
    setProblem(failed);
    if (failed === null) setOpen(false);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => setOpen(busy ? open : next)}>
      <DialogTrigger asChild>
        <Button variant="ghost">Decline</Button>
      </DialogTrigger>
      <DialogContent title="Decline Action" description="The check reads your reason before its next run.">
        <form noValidate onSubmit={submit} className="m-0 flex flex-col gap-4">
          <fieldset
            className="m-0 flex min-w-0 flex-col gap-1 border-0 p-0"
            aria-invalid={errors.reason === undefined ? undefined : true}
            aria-describedby={errors.reason === undefined ? undefined : "decline-reason-error"}
          >
            <Text as="legend" variant="label" className="p-0">
              Reason
            </Text>
            <div className="flex flex-col">
              {DECLINE_REASONS.map((option) => (
                <Choice
                  key={option}
                  name="reason"
                  value={option}
                  label={option}
                  checked={reason === option}
                  onChange={() => {
                    setReason(option);
                    setErrors((current) => ({ ...current, reason: undefined }));
                  }}
                />
              ))}
            </div>
            {errors.reason === undefined ? null : (
              <Text as="p" id="decline-reason-error" variant="caption" className="m-0 text-negative">
                {errors.reason}
              </Text>
            )}
          </fieldset>
          <TextAreaField
            id="decline-note"
            name="note"
            label="Note (optional unless Other)"
            error={errors.note}
            onChange={() => setErrors((current) => ({ ...current, note: undefined }))}
          />
          <Problem text={problem} />
          <div className="flex justify-end gap-2">
            <DialogClose asChild>
              <Button variant="ghost" disabled={busy}>
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" variant="primary" disabled={busy}>
              Decline Action
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ReviewDecision({
  actionId,
  amounts,
  help,
}: Readonly<{ actionId: string; amounts: readonly EditableAmount[]; help: ReactNode }>) {
  const send = useSend(actionId);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const approve = async () => {
    setBusy(true);
    const failed = await send("approve", note.trim() === "" ? {} : { note: note.trim() });
    setBusy(false);
    setProblem(failed);
  };

  return (
    <div className="flex flex-col gap-3">
      <TextAreaField
        id="decision-note"
        label="Note for the team (optional)"
        value={note}
        onChange={(event) => setNote(event.target.value)}
      />
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={approve} disabled={busy}>
          Approve
        </Button>
        {amounts.length > 0 ? <EditAmounts amounts={amounts} note={note.trim()} send={send} /> : null}
        <Decline send={send} />
      </div>
      <Problem text={problem} />
      {help}
    </div>
  );
}

export function MarkDone({ actionId }: Readonly<{ actionId: string }>) {
  const send = useSend(actionId);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const done = async () => {
    setBusy(true);
    const failed = await send("done", {});
    setBusy(false);
    setProblem(failed);
  };
  return (
    <div className="flex flex-col gap-2">
      <div>
        <Button variant="primary" onClick={done} disabled={busy}>
          Mark done
        </Button>
      </div>
      <Problem text={problem} />
    </div>
  );
}
