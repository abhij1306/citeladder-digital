"use client";

import { Button, Dialog, DialogClose, DialogContent, DialogTrigger, Text, type ButtonProps } from "@citeladder/ui";
import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { z } from "zod";
import { failureText, requestJson } from "@/lib/send-json";

export type FieldErrors = Readonly<Record<string, string | undefined>>;

export type SendFormProps = {
  readonly request: { readonly url: string; readonly method: "POST" | "PATCH" };
  readonly read: (form: FormData) => unknown;
  readonly schema: z.ZodType;
  readonly messages: Readonly<Record<string, string>>;
  readonly taken?: Readonly<Record<string, string>>;
  readonly submitLabel: string;
  readonly cancel?: ReactNode;
  readonly onSaved?: (id: string) => void;
  readonly children: (errors: FieldErrors) => ReactNode;
};

type Problem = { readonly fields: FieldErrors; readonly text: string | null };

const savedSchema = z.object({ id: z.string() });
const CLEAR: Problem = { fields: {}, text: null };
const CHECK = "Check this value.";

export function textValue(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
}

export function optionalText(form: FormData, name: string): string | null {
  const value = textValue(form, name);
  return value === "" ? null : value;
}

function namedElement(form: HTMLFormElement, name: string): Element | undefined {
  return [...form.elements].find((element) => element.getAttribute("name") === name);
}

function problemFor(
  form: HTMLFormElement,
  names: readonly string[],
  messages: Readonly<Record<string, string>>,
): Problem {
  const shown = names.filter((name) => namedElement(form, name) !== undefined);
  return {
    fields: Object.fromEntries(shown.map((name) => [name, messages[name] ?? CHECK])),
    text: shown.length === 0 ? (messages["form"] ?? CHECK) : null,
  };
}

function issueNames(error: z.ZodError): readonly string[] {
  return error.issues.flatMap((issue) => issue.path.filter((part) => typeof part === "string").slice(-1));
}

function focusFirst(form: HTMLFormElement, fields: FieldErrors) {
  const first = [...form.elements].find((element) => fields[element.getAttribute("name") ?? ""] !== undefined);
  if (first instanceof HTMLElement) first.focus();
}

export function SendForm(props: Readonly<SendFormProps>) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem>(CLEAR);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const show = (next: Problem) => {
      setProblem(next);
      focusFirst(form, next.fields);
    };
    const body = props.read(new FormData(form));
    const checked = props.schema.safeParse(body);
    if (!checked.success) {
      show(problemFor(form, issueNames(checked.error), props.messages));
      return;
    }
    setBusy(true);
    const sent = await requestJson({ ...props.request, body }, savedSchema);
    setBusy(false);
    if (sent.kind === "ok") {
      setProblem(CLEAR);
      props.onSaved?.(sent.data.id);
      router.refresh();
      return;
    }
    const named = sent.kind === "rejected" && sent.fields.length > 0 ? sent : null;
    const messages = named?.code === "conflict" ? (props.taken ?? {}) : props.messages;
    show(named === null ? { fields: {}, text: failureText(sent) } : problemFor(form, named.fields, messages));
  };
  return (
    <form noValidate onSubmit={submit} className="flex min-w-0 flex-col gap-4">
      {props.children(problem.fields)}
      {problem.text === null ? null : (
        <Text as="p" role="alert" className="m-0 text-negative">
          {problem.text}
        </Text>
      )}
      <div className="flex justify-end gap-2">
        {props.cancel}
        <Button type="submit" variant="primary" disabled={busy}>
          {props.submitLabel}
        </Button>
      </div>
    </form>
  );
}

export type FormDialogProps = Omit<SendFormProps, "cancel"> & {
  readonly title: string;
  readonly description?: string;
  readonly trigger: string;
  readonly triggerLabel?: string;
  readonly variant?: ButtonProps["variant"];
  readonly size?: ButtonProps["size"];
};

export function FormDialog({
  title,
  description,
  trigger,
  triggerLabel,
  variant,
  size,
  onSaved,
  ...form
}: Readonly<FormDialogProps>) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant={variant} size={size} aria-label={triggerLabel}>
          {trigger}
        </Button>
      </DialogTrigger>
      <DialogContent title={title} description={description}>
        <SendForm
          {...form}
          cancel={
            <DialogClose asChild>
              <Button variant="ghost">Cancel</Button>
            </DialogClose>
          }
          onSaved={(id) => {
            setOpen(false);
            onSaved?.(id);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
