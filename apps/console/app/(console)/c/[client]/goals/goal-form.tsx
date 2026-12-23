"use client";

import type { GoalMetric } from "@citeladder/core";
import { Button, Dialog, DialogClose, DialogContent, DialogTrigger, Field, Text } from "@citeladder/ui";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { readGoalForm } from "@/lib/goal-form";
import type { GoalField } from "@/lib/goals";
import { failureText, sendJson } from "@/lib/send-json";

type GoalFormProps = {
  readonly url: string;
  readonly month: string;
  readonly title: string;
  readonly fields: readonly GoalField[];
  readonly prefilledFrom: string | null;
};

const INVALID = "Enter an amount above 0, or leave it empty for no goal.";

function typedGoals(form: HTMLFormElement, fields: readonly GoalField[]): Partial<Record<GoalMetric, string>> {
  const data = new FormData(form);
  return Object.fromEntries(
    fields.map(({ metric }) => {
      const typed = data.get(metric);
      return [metric, typeof typed === "string" ? typed : ""];
    }),
  );
}

function GoalForm({ url, month, fields, done }: Readonly<GoalFormProps & { done: () => void }>) {
  const router = useRouter();
  const [invalid, setInvalid] = useState<readonly GoalMetric[]>([]);
  const [notice, setNotice] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const read = readGoalForm(typedGoals(form, fields));
    setNotice(undefined);
    if (read.kind === "invalid") {
      setInvalid(read.metrics);
      form.querySelector<HTMLInputElement>(`[name="${read.metrics[0]}"]`)?.focus();
      return;
    }
    setInvalid([]);
    setBusy(true);
    const result = await sendJson({ url, method: "POST", body: { month, targets: read.targets } });
    setBusy(false);
    if (result.kind !== "ok") {
      setNotice(failureText(result));
      return;
    }
    done();
    router.refresh();
  };
  return (
    <form noValidate onSubmit={submit} className="m-0 flex flex-col gap-4">
      {fields.map((field) => (
        <Field
          key={field.metric}
          id={`goal-${field.metric}`}
          name={field.metric}
          label={field.label}
          help={field.help}
          defaultValue={field.value}
          inputMode="decimal"
          autoComplete="off"
          error={invalid.includes(field.metric) ? INVALID : undefined}
        />
      ))}
      {notice === undefined ? null : (
        <Text as="p" role="alert" className="m-0 text-negative">
          {notice}
        </Text>
      )}
      <div className="flex justify-end gap-2">
        <DialogClose asChild>
          <Button variant="ghost" disabled={busy}>
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" variant="primary" disabled={busy}>
          Save goals
        </Button>
      </div>
    </form>
  );
}

export function GoalDialog(props: Readonly<GoalFormProps>) {
  const [open, setOpen] = useState(false);
  const basis = props.prefilledFrom === null ? "" : ` Filled in from ${props.prefilledFrom}.`;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="primary">Set goals</Button>
      </DialogTrigger>
      <DialogContent title={`Goals for ${props.title}`} description={`Leave a field empty for no goal.${basis}`}>
        <GoalForm {...props} done={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}
