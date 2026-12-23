"use client";

import { PAGE_TEST_DECISIONS, LIMITS, pageTestUpdateSchema } from "@citeladder/core";
import { Button, Card, CardBody, CardHeader, Choice, Field, Text, TextAreaField } from "@citeladder/ui";
import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { DECISION_LABELS } from "@/lib/page-test-labels";
import { failureText, sendJson } from "@/lib/send-json";

type TestRef = Readonly<{ clientId: string; testId: string }>;

function useUpdate({ clientId, testId }: TestRef) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | undefined>();
  const send = async (body: unknown, whenInvalid: string) => {
    const parsed = pageTestUpdateSchema.safeParse(body);
    if (!parsed.success) {
      setNotice(whenInvalid);
      return;
    }
    setNotice(undefined);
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
  return { busy, notice, send };
}

function Notice({ children }: Readonly<{ children: ReactNode }>) {
  return children === undefined ? null : (
    <Text as="p" role="alert" className="m-0 text-negative">
      {children}
    </Text>
  );
}

export function EnterResults(test: TestRef) {
  const { busy, notice, send } = useUpdate(test);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void send(
      {
        kind: "results",
        control: { sessions: form.get("controlSessions"), conversions: form.get("controlConversions") },
        variant: { sessions: form.get("variantSessions"), conversions: form.get("variantConversions") },
      },
      "Enter whole numbers. Each side needs at least one visit and cannot have more conversions than visits.",
    );
  };
  return (
    <Card aria-labelledby="enter-results">
      <CardHeader titleId="enter-results" title="Results from the testing tool" />
      <CardBody>
        <form noValidate onSubmit={submit} className="m-0 flex max-w-xl flex-col gap-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field id="control-sessions" name="controlSessions" label="Original: visits" inputMode="numeric" />
            <Field
              id="control-conversions"
              name="controlConversions"
              label="Original: conversions"
              inputMode="numeric"
            />
            <Field id="variant-sessions" name="variantSessions" label="Changed: visits" inputMode="numeric" />
            <Field
              id="variant-conversions"
              name="variantConversions"
              label="Changed: conversions"
              inputMode="numeric"
            />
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
  const { busy, notice, send } = useUpdate(test);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void send({ kind: "decision", decision: form.get("decision"), note: form.get("note") }, "Pick what happens next.");
  };
  return (
    <Card aria-labelledby="decide-test">
      <CardHeader titleId="decide-test" title="What happens next?" />
      <CardBody>
        <form noValidate onSubmit={submit} className="m-0 flex max-w-xl flex-col gap-4">
          <fieldset aria-label="Decision" className="m-0 flex min-w-0 flex-col border-0 p-0">
            {PAGE_TEST_DECISIONS.map((decision) => (
              <Choice key={decision} name="decision" value={decision} label={DECISION_LABELS[decision]} />
            ))}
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
      <Button variant="ghost" disabled={busy} onClick={() => void send({ kind: "cancel" }, "")}>
        Cancel this test
      </Button>
      <Text variant="caption" tone="secondary">
        A cancelled test stays in the log without a result.
      </Text>
      <Notice>{notice}</Notice>
    </div>
  );
}
