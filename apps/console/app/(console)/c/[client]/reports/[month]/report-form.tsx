"use client";

import { LIMITS, reportChangeSchema } from "@citeladder/core";
import { Button, Card, CardHeader, Text, TextAreaField } from "@citeladder/ui";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { failureText, sendJson } from "@/lib/send-json";

export type WorkChoice = {
  readonly id: string;
  readonly title: string;
  readonly detail: string;
  readonly shown: boolean;
};

type ReportFormProps = {
  readonly url: string;
  readonly summary: string;
  readonly done: readonly WorkChoice[];
  readonly next: readonly WorkChoice[];
};

const BAD_SUMMARY = `Use up to ${LIMITS.reportSummaryChars} characters in English or Hindi, without emoji.`;

function WorkChoices({
  legend,
  empty,
  work,
}: Readonly<{ legend: string; empty: string; work: readonly WorkChoice[] }>) {
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
      <Text as="legend" variant="label" className="mb-1 p-0">
        {legend}
      </Text>
      {work.length === 0 ? (
        <Text as="p" tone="secondary" className="m-0">
          {empty}
        </Text>
      ) : null}
      {work.map((item) => (
        <Text as="label" key={item.id} className="flex min-w-0 items-start gap-2">
          <input
            type="checkbox"
            name="shown"
            value={item.id}
            defaultChecked={item.shown}
            className="mt-0.5 size-4 shrink-0 accent-primary"
          />
          <span className="min-w-0">
            {item.title}
            <Text tone="secondary" className="block">
              {item.detail}
            </Text>
          </span>
        </Text>
      ))}
    </fieldset>
  );
}

export function ReportForm({ url, summary, done, next }: Readonly<ReportFormProps>) {
  const router = useRouter();
  const [state, setState] = useState<"saved" | "changed" | "saving">("saved");
  const [error, setError] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const shown = new Set(data.getAll("shown"));
    const hidden = [...done, ...next].map((item) => item.id).filter((id) => !shown.has(id));
    const parsed = reportChangeSchema.safeParse({ kind: "save", summary: data.get("summary"), hidden });
    setNotice(undefined);
    setError(parsed.success ? undefined : BAD_SUMMARY);
    if (!parsed.success) {
      form.querySelector("textarea")?.focus();
      return;
    }
    setState("saving");
    const sent = await sendJson({ url, method: "PATCH", body: parsed.data });
    if (sent.kind !== "ok") {
      setState("changed");
      setNotice(failureText(sent));
      return;
    }
    setState("saved");
    router.refresh();
  };

  return (
    <Card aria-labelledby="report-text">
      <CardHeader titleId="report-text" title="What the client reads" />
      <form noValidate onSubmit={submit} onInput={() => setState("changed")} className="m-0 p-4 pt-2">
        <fieldset disabled={state === "saving"} className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0">
          <TextAreaField
            id="report-summary"
            name="summary"
            label="Summary"
            rows={6}
            defaultValue={summary}
            error={error}
          />
          <WorkChoices
            legend="What we did"
            empty="No finished work this month. Work marked Done in the growth plan and Actions applied this month appear here."
            work={done}
          />
          <WorkChoices
            legend="What comes next"
            empty="Nothing is planned. Open items of the growth plan appear here."
            work={next}
          />
          {notice === undefined ? null : (
            <Text as="p" role="alert" className="m-0 text-negative">
              {notice}
            </Text>
          )}
          <div className="flex flex-wrap items-center justify-end gap-3">
            <Text role="status" tone="secondary">
              {state === "changed" ? "Not saved yet. The PDF shows the last saved text." : ""}
            </Text>
            <Button type="submit" variant="primary" disabled={state !== "changed"}>
              Save
            </Button>
          </div>
        </fieldset>
      </form>
    </Card>
  );
}
