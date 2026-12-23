"use client";

import { PAGE_TEST_DECISIONS, LIMITS, pageTestUpdateSchema } from "@citeladder/core";
import { Button, Card, CardBody, CardHeader, Choice, Field, Text, TextAreaField } from "@citeladder/ui";
import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { DECISION_LABELS } from "@/lib/page-test-labels";
import { failureText, sendJson } from "@/lib/send-json";

type TestRef = Readonly<{ clientId: string; testId: string }>;

function fieldName(path: readonly PropertyKey[]): string {
  const [first, second] = path.map(String);
  if (first === undefined || second === undefined) return first ?? "";
  return `${first}${second.charAt(0).toUpperCase()}${second.slice(1)}`;
}

const RESULT_FIELDS = [
  { id: "control-sessions", name: "controlSessions", label: "Original: visits" },
  { id: "control-conversions", name: "controlConversions", label: "Original: conversions" },
  { id: "variant-sessions", name: "variantSessions", label: "Changed: visits" },
  { id: "variant-conversions", name: "variantConversions", label: "Changed: conversions" },
] as const;
const NEEDS_VISITS = "Enter a whole number of 1 or more.";
const NEEDS_CONVERSIONS = "Enter a whole number, not above the visits. Type 0 if there were none.";

const resultError = (name: string) => (name.endsWith("Sessions") ? NEEDS_VISITS : NEEDS_CONVERSIONS);

function useUpdate({ clientId, testId }: TestRef) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | undefined>();
  const [invalid, setInvalid] = useState<readonly string[]>([]);
  const send = async (body: unknown, form?: HTMLFormElement) => {
    const parsed = pageTestUpdateSchema.safeParse(body);
    setNotice(undefined);
    if (!parsed.success) {
      const names = parsed.error.issues.map((issue) => fieldName(issue.path));
      setInvalid(names);
      const fields = [...(form?.querySelectorAll<HTMLInputElement>("input[name]") ?? [])];
      fields.find((field) => names.includes(field.name))?.focus();
      return;
    }
    setInvalid([]);
    setBusy(true);
    const sent = await sendJson({
      url: `/api/c/${clientId}/page-tests/${testId}`,
      method: "PATCH",
      body: parsed.data,
    });
    setBusy(false);
    if (sent.kind === "ok") router.refresh();
    else setNotice(failureText(sent));
  };
  return { busy, notice, invalid, send };
}

function Notice({ children }: Readonly<{ children: ReactNode }>) {
  return children === undefined ? null : (
    <Text as="p" role="alert" className="m-0 text-negative">
      {children}
    </Text>
  );
}

export function EnterResults(test: TestRef) {
  const { busy, notice, invalid, send } = useUpdate(test);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void send(
      {
        kind: "results",
        control: { sessions: form.get("controlSessions"), conversions: form.get("controlConversions") },
        variant: { sessions: form.get("variantSessions"), conversions: form.get("variantConversions") },
      },
      event.currentTarget,
    );
  };
  return (
    <Card aria-labelledby="enter-results">
      <CardHeader titleId="enter-results" title="Results from the testing tool" />
      <CardBody>
        <form noValidate onSubmit={submit} className="m-0 flex max-w-xl flex-col gap-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {RESULT_FIELDS.map((field) => (
              <Field
                key={field.id}
                {...field}
                inputMode="numeric"
                autoComplete="off"
                error={invalid.includes(field.name) ? resultError(field.name) : undefined}
              />
            ))}
          </div>
          <Notice>{notice}</Notice>
          <div>
            <Button type="submit" variant="primary" disabled={busy}>
              Save results
            </Button>
          </div>
        </form>
      </CardBody>
    </Card>
  );
}

export function DecideTest(test: TestRef) {
  const { busy, notice, invalid, send } = useUpdate(test);
  const undecided = invalid.includes("decision");
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void send({ kind: "decision", decision: form.get("decision"), note: form.get("note") }, event.currentTarget);
  };
  return (
    <Card aria-labelledby="decide-test">
      <CardHeader titleId="decide-test" title="What happens next?" />
      <CardBody>
        <form noValidate onSubmit={submit} className="m-0 flex max-w-xl flex-col gap-4">
          <fieldset
            aria-label="Decision"
            aria-describedby={undecided ? "decision-error" : undefined}
            className="m-0 flex min-w-0 flex-col border-0 p-0"
          >
            {PAGE_TEST_DECISIONS.map((decision) => (
              <Choice
                key={decision}
                name="decision"
                value={decision}
                label={DECISION_LABELS[decision]}
                aria-invalid={undecided ? true : undefined}
              />
            ))}
            {undecided ? (
              <Text as="p" id="decision-error" variant="caption" className="m-0 text-negative">
                Pick what happens next.
              </Text>
            ) : null}
          </fieldset>
          <TextAreaField
            id="decision-note"
            name="note"
            label="What did we learn? (optional)"
            rows={2}
            maxLength={LIMITS.pageTestTextChars}
          />
          <Notice>{notice}</Notice>
          <div>
            <Button type="submit" variant="primary" disabled={busy}>
              Save decision
            </Button>
          </div>
        </form>
      </CardBody>
    </Card>
  );
}

export function CancelTest(test: TestRef) {
  const { busy, notice, send } = useUpdate(test);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button variant="ghost" disabled={busy} onClick={() => void send({ kind: "cancel" })}>
        Cancel this test
      </Button>
      <Text variant="caption" tone="secondary">
        A cancelled test stays in the log without a result.
      </Text>
      <Notice>{notice}</Notice>
    </div>
  );
}
