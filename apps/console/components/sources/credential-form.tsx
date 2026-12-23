"use client";

import { credentialProblems, type DirectAuth, type DirectSource } from "@citeladder/core";
import { Button, Choice, Field, Text, TextAreaField } from "@citeladder/ui";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { formText } from "@/lib/form-text";
import { failureText, postJson } from "@/lib/send-json";
import { SOURCE_FORMS, sourcesPath, type SignIn, type SourceField } from "@/lib/source-forms";
import { sourceAnswerSchema, type SourceAnswer } from "@/lib/source-view";
import { TestResult } from "./test-result";

export type CredentialFormProps = Readonly<{
  clientId: string;
  source: DirectSource;
  account?: string | undefined;
  setBusy: (busy: boolean) => void;
  close: () => void;
  leave: (sending: boolean) => ReactNode;
  children?: ReactNode;
}>;

type Errors = Readonly<Record<string, string>>;

function CredentialField({
  id,
  field,
  error,
}: Readonly<{ id: string; field: SourceField; error: string | undefined }>) {
  if (field.kind === "file_text") {
    return (
      <TextAreaField
        id={id}
        name={field.name}
        label={field.label}
        rows={6}
        error={error}
        autoComplete="off"
        spellCheck={false}
        className="font-mono text-[13px]"
      />
    );
  }
  return (
    <Field
      id={id}
      name={field.name}
      label={field.label}
      type={field.kind === "secret" ? "password" : "text"}
      autoComplete={field.kind === "secret" ? "new-password" : "off"}
      spellCheck={false}
      help={field.help}
      error={error}
    />
  );
}

function HowTo({ signIn }: Readonly<{ signIn: SignIn }>) {
  return (
    <div className="flex flex-col gap-2 rounded-md bg-muted p-3">
      <Text variant="label">Where to get these</Text>
      <ol className="m-0 flex list-decimal flex-col gap-1 pl-4">
        {signIn.steps.map((step) => (
          <li key={step}>
            <Text>{step}</Text>
          </li>
        ))}
      </ol>
      <a
        href={signIn.guide.href}
        target="_blank"
        rel="noreferrer"
        className="self-start text-sm leading-5 font-medium text-foreground underline underline-offset-2"
      >
        {signIn.guide.label}
      </a>
    </div>
  );
}

export function CredentialForm(props: CredentialFormProps) {
  const { clientId, source, account } = props;
  const form = SOURCE_FORMS[source];
  const id = useId();
  const [auth, setAuth] = useState<DirectAuth>(form.signIns[0].auth);
  const [typed, setTyped] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [notice, setNotice] = useState<string | undefined>();
  const [sending, setSending] = useState(false);
  const [answer, setAnswer] = useState<SourceAnswer | undefined>();
  const signIn = form.signIns.find((entry) => entry.auth === auth) ?? form.signIns[0];

  const showErrors = (element: HTMLFormElement, fields: readonly string[], conflict: boolean) => {
    const messages = Object.fromEntries(
      [
        {
          name: "account",
          invalid: conflict
            ? "Another account is connected for this client. Disconnect it first."
            : form.account.invalid,
        },
        ...signIn.fields,
      ]
        .filter((field) => fields.includes(field.name))
        .map((field) => [field.name, field.invalid]),
    );
    setErrors(messages);
    const first = Object.keys(messages)[0];
    element.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const element = event.currentTarget;
    const entered = new FormData(element);
    const target = account ?? formText(entered, "account");
    const values = Object.fromEntries(signIn.fields.map((field) => [field.name, formText(entered, field.name)]));
    const body = { source, auth, account: target, ...values };
    setTyped(target);
    const invalid = credentialProblems(body);
    setNotice(undefined);
    if (invalid.length > 0) {
      showErrors(element, invalid, false);
      return;
    }
    setErrors({});
    setSending(true);
    props.setBusy(true);
    const sent = await postJson(sourcesPath(clientId), body, sourceAnswerSchema);
    setSending(false);
    props.setBusy(false);
    if (sent.kind === "ok") {
      setAnswer(sent.data);
      return;
    }
    if (sent.kind === "rejected" && sent.fields.length > 0) {
      showErrors(element, sent.fields, sent.code === "conflict");
      return;
    }
    setNotice(failureText(sent));
  };

  if (answer !== undefined) {
    return <TestResult answer={answer} close={props.close} edit={() => setAnswer(undefined)} name={form.name} />;
  }

  return (
    <form noValidate onSubmit={submit} className="m-0 flex flex-col gap-4">
      {props.children}
      {form.signIns.length === 1 ? null : (
        <fieldset disabled={sending} className="m-0 flex min-w-0 flex-col gap-1 border-0 p-0">
          <Text as="legend" variant="label" className="p-0">
            Sign in with
          </Text>
          <div className="flex flex-wrap gap-x-4">
            {form.signIns.map((entry) => (
              <Choice
                key={entry.auth}
                name={`${id}-auth`}
                value={entry.auth}
                label={entry.label}
                checked={auth === entry.auth}
                onChange={() => {
                  setAuth(entry.auth);
                  setErrors({});
                }}
              />
            ))}
          </div>
        </fieldset>
      )}
      <HowTo signIn={signIn} />
      {account === undefined ? (
        <Field
          id={`${id}-account`}
          name="account"
          label={form.account.label}
          help={form.account.help}
          autoComplete="off"
          spellCheck={false}
          defaultValue={typed}
          error={errors["account"]}
        />
      ) : null}
      {signIn.fields.map((field) => (
        <CredentialField
          key={`${auth}-${field.name}`}
          id={`${id}-${auth}-${field.name}`}
          field={field}
          error={errors[field.name]}
        />
      ))}
      <Text as="p" variant="caption" tone="secondary" className="m-0">
        Saved encrypted. Nobody can read them here again, only replace them.
      </Text>
      {notice === undefined ? null : (
        <Text as="p" role="alert" className="m-0 text-negative">
          {notice}
        </Text>
      )}
      <div className="flex items-center justify-end gap-2">
        {props.leave(sending)}
        <Button type="submit" variant="primary" disabled={sending}>
          {sending ? "Testing" : "Save and test"}
        </Button>
      </div>
    </form>
  );
}
