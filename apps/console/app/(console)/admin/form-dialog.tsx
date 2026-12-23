"use client";

import {
  Button,
  Choice,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTrigger,
  Field,
  SelectField,
  Text,
} from "@citeladder/ui";
import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import type { z } from "zod";
import { failureText, sendJson } from "@/lib/send-json";

export type FieldSpec =
  | {
      readonly kind: "text";
      readonly name: string;
      readonly label: string;
      readonly type?: "text" | "email" | "password";
      readonly inputMode?: "numeric";
      readonly help?: string;
      readonly defaultValue?: string;
      readonly invalid: string;
      readonly conflict?: string;
    }
  | {
      readonly kind: "select";
      readonly name: string;
      readonly label: string;
      readonly options: readonly { readonly value: string; readonly label: string }[];
      readonly defaultValue: string;
      readonly invalid: string;
    }
  | {
      readonly kind: "choice";
      readonly name: string;
      readonly label: string;
      readonly options: readonly { readonly value: string; readonly label: string }[];
      readonly invalid: string;
    };

export type FormDialogProps = {
  readonly trigger: string;
  readonly quiet?: boolean;
  readonly title: string;
  readonly submit: string;
  readonly url: string;
  readonly schema: z.ZodType;
  readonly fields: readonly FieldSpec[];
  readonly next?: (values: FormData) => string;
};

type Errors = Readonly<Record<string, string>>;

function FormField({ field, id, error }: Readonly<{ field: FieldSpec; id: string; error: string | undefined }>) {
  switch (field.kind) {
    case "text":
      return (
        <Field
          id={id}
          name={field.name}
          label={field.label}
          type={field.type ?? "text"}
          inputMode={field.inputMode}
          defaultValue={field.defaultValue}
          autoComplete={field.type === "password" ? "new-password" : "off"}
          help={field.help}
          error={error}
        />
      );
    case "select":
      return (
        <SelectField id={id} name={field.name} label={field.label} defaultValue={field.defaultValue} error={error}>
          {field.options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </SelectField>
      );
    case "choice":
      return (
        <fieldset className="m-0 flex min-w-0 flex-col gap-1 border-0 p-0">
          <Text as="legend" variant="label" className="p-0">
            {field.label}
          </Text>
          <div className="flex flex-wrap gap-x-4">
            {field.options.map((option, index) => (
              <Choice
                key={option.value}
                name={field.name}
                value={option.value}
                label={option.label}
                defaultChecked={index === 0}
              />
            ))}
          </div>
        </fieldset>
      );
    default: {
      const unreachable: never = field;
      return unreachable;
    }
  }
}

function FormBody({ props, done }: Readonly<{ props: FormDialogProps; done: () => void }>) {
  const id = useId();
  const router = useRouter();
  const [errors, setErrors] = useState<Errors>({});
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<string | undefined>();

  const show = (form: HTMLFormElement, next: Errors) => {
    setErrors(next);
    setNotice(undefined);
    const first = props.fields.find((field) => next[field.name] !== undefined);
    const control = first === undefined ? null : form.querySelector<HTMLInputElement>(`[name="${first.name}"]`);
    control?.focus();
  };

  const clearError = (event: FormEvent<HTMLFormElement>) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return;
    if (errors[target.name] === undefined) return;
    setErrors(Object.fromEntries(Object.entries(errors).filter(([name]) => name !== target.name)));
  };

  const messagesFor = (names: readonly string[], kind: string): Errors =>
    Object.fromEntries(
      props.fields
        .filter((field) => names.includes(field.name))
        .map((field) => [field.name, kind === "conflict" && field.kind === "text" ? field.conflict : field.invalid])
        .filter((entry): entry is [string, string] => entry[1] !== undefined),
    );

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const parsed = props.schema.safeParse(Object.fromEntries(values));
    if (!parsed.success) {
      show(
        form,
        messagesFor(
          parsed.error.issues.map((issue) => String(issue.path[0])),
          "invalid",
        ),
      );
      return;
    }
    setPending(true);
    setNotice(undefined);
    const result = await sendJson({ url: props.url, method: "POST", body: parsed.data });
    setPending(false);
    switch (result.kind) {
      case "ok":
        done();
        if (props.next !== undefined) router.push(props.next(values));
        router.refresh();
        return;
      case "rejected": {
        const messages = messagesFor(result.fields, result.code);
        if (Object.keys(messages).length > 0) show(form, messages);
        else setNotice(failureText(result));
        return;
      }
      case "failed":
        setNotice(failureText(result));
        return;
      default: {
        const unreachable: never = result;
        return unreachable;
      }
    }
  };

  return (
    <form noValidate onSubmit={submit} onInput={clearError} className="m-0 flex flex-col gap-4">
      {props.fields.map((field) => (
        <FormField key={field.name} field={field} id={`${id}-${field.name}`} error={errors[field.name]} />
      ))}
      {notice === undefined ? null : (
        <Text as="p" role="alert" className="m-0 text-negative">
          {notice}
        </Text>
      )}
      <div className="flex justify-end gap-2">
        <DialogClose asChild>
          <Button variant="ghost">Cancel</Button>
        </DialogClose>
        <Button type="submit" variant="primary" disabled={pending}>
          {props.submit}
        </Button>
      </div>
    </form>
  );
}

export function FormDialog(props: Readonly<FormDialogProps>) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant={props.quiet === true ? "secondary" : "primary"}>{props.trigger}</Button>
      </DialogTrigger>
      <DialogContent title={props.title}>
        <FormBody props={props} done={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}
