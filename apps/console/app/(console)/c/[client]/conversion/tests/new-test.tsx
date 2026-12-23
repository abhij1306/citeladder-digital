"use client";

import {
  CONVERSION_EVENTS,
  LIMITS,
  newPageTestSchema,
  PAGE_TEST_DESIGNS,
  type ConversionEvent,
  type DateSpan,
  type PageTestDesign,
} from "@citeladder/core";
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
  TextAreaField,
} from "@citeladder/ui";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { z } from "zod";
import { DESIGN_LABELS, GOAL_LABELS } from "@/lib/page-test-labels";
import { failureText, postJson } from "@/lib/send-json";

const FIELD_ERRORS = {
  hypothesis: "Say what you expect to happen and why.",
  change: "Say what changes on the page.",
  page: "Enter the page address or its path, such as /products/quilt.",
  variantPage: "Enter the address of the other page. It must differ from the first one.",
  resultSource: "Name the tool that runs the split test.",
  startsOn: "Pick the first day of the test.",
  endsOn: `Pick a last day that gives ${LIMITS.pageTestMinDays} to ${LIMITS.pageTestDays} days.`,
  liftPercent: `Enter a whole number from 1 to ${LIMITS.pageTestLiftPercent}.`,
} as const;
type FieldName = keyof typeof FIELD_ERRORS;
const FIELD_NAMES = Object.keys(FIELD_ERRORS) as readonly FieldName[];

const DESIGN_HELP: Readonly<Record<PageTestDesign, string>> = {
  before_after:
    "Compares the test days with the same number of days just before them. Other changes can blur the result.",
  two_pages: "Compares two pages over the same days, for example two landing pages behind the same ad.",
  entered:
    "A testing tool splits visitors at random. Type its numbers here when it ends. This gives the surest answer.",
};

type FormProps = Readonly<{
  clientId: string;
  goal: ConversionEvent;
  dates: DateSpan;
  busy: boolean;
  setBusy: (busy: boolean) => void;
}>;

function NewTestForm({ clientId, goal, dates, busy, setBusy }: FormProps) {
  const router = useRouter();
  const [design, setDesign] = useState<PageTestDesign>("before_after");
  const [invalid, setInvalid] = useState<readonly string[]>([]);
  const [notice, setNotice] = useState<string | undefined>();
  const errorFor = (name: FieldName) => (invalid.includes(name) ? FIELD_ERRORS[name] : undefined);

  const show = (form: HTMLFormElement, fields: readonly string[]) => {
    setInvalid(fields);
    const first = FIELD_NAMES.find((name) => fields.includes(name));
    if (first !== undefined) form.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    setNotice(undefined);
    const parsed = newPageTestSchema.safeParse(values);
    if (!parsed.success) {
      show(
        form,
        parsed.error.issues.map((issue) => String(issue.path[0])),
      );
      return;
    }
    setInvalid([]);
    setBusy(true);
    const sent = await postJson(`/api/c/${clientId}/page-tests`, parsed.data, z.object({ id: z.uuid() }));
    setBusy(false);
    if (sent.kind === "ok") {
      router.push(`/c/${clientId}/conversion/tests/${sent.data.id}`);
      return;
    }
    if (sent.kind === "rejected" && sent.code === "invalid") show(form, sent.fields);
    else setNotice(failureText(sent));
  };

  return (
    <form noValidate onSubmit={submit} className="m-0 flex flex-col gap-4">
      <TextAreaField
        id="test-hypothesis"
        name="hypothesis"
        label="What do you expect, and why?"
        rows={2}
        maxLength={LIMITS.pageTestTextChars}
        placeholder="Showing the delivery date near the price will get more orders, because buyers ask about it."
        error={errorFor("hypothesis")}
      />
      <TextAreaField
        id="test-change"
        name="change"
        label="What changes on the page?"
        rows={2}
        maxLength={LIMITS.pageTestTextChars}
        error={errorFor("change")}
      />
      <fieldset className="m-0 flex min-w-0 flex-col gap-1 border-0 p-0" aria-describedby="test-design-help">
        <Text as="legend" variant="label" className="p-0">
          How is it compared?
        </Text>
        <div className="flex flex-col">
          {PAGE_TEST_DESIGNS.map((value) => (
            <Choice
              key={value}
              name="design"
              value={value}
              label={DESIGN_LABELS[value]}
              checked={design === value}
              onChange={() => setDesign(value)}
            />
          ))}
        </div>
        <Text as="p" id="test-design-help" variant="caption" tone="secondary" className="m-0">
          {DESIGN_HELP[design]}
        </Text>
      </fieldset>
      <Field
        id="test-page"
        name="page"
        label={design === "two_pages" ? "Current page" : "Page"}
        autoComplete="off"
        help="The first page of the visit, as people arrive from ads or links."
        error={errorFor("page")}
      />
      {design === "two_pages" ? (
        <Field
          id="test-variant-page"
          name="variantPage"
          label="New page"
          autoComplete="off"
          error={errorFor("variantPage")}
        />
      ) : null}
      {design === "entered" ? (
        <Field
          id="test-source"
          name="resultSource"
          label="Testing tool"
          autoComplete="off"
          maxLength={LIMITS.pageTestToolChars}
          error={errorFor("resultSource")}
        />
      ) : null}
      <SelectField id="test-goal" name="goal" label="Goal" defaultValue={goal}>
        {CONVERSION_EVENTS.map((event) => (
          <option key={event} value={event}>
            {GOAL_LABELS[event]}
          </option>
        ))}
      </SelectField>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field
          id="test-starts"
          name="startsOn"
          type="date"
          label="First day"
          defaultValue={dates.from}
          error={errorFor("startsOn")}
        />
        <Field
          id="test-ends"
          name="endsOn"
          type="date"
          label="Last day"
          defaultValue={dates.to}
          error={errorFor("endsOn")}
        />
      </div>
      <Field
        id="test-lift"
        name="liftPercent"
        type="number"
        inputMode="numeric"
        min={1}
        max={LIMITS.pageTestLiftPercent}
        label="Smallest improvement worth finding (%)"
        defaultValue={20}
        help="A change from 3% to 3.6% is a 20% improvement. Smaller improvements need many more visits."
        error={errorFor("liftPercent")}
      />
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
          Add test
        </Button>
      </div>
    </form>
  );
}

export function NewTestDialog(props: Readonly<{ clientId: string; goal: ConversionEvent; dates: DateSpan }>) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(next) => setOpen(busy ? open : next)}>
      <DialogTrigger asChild>
        <Button variant="primary">New test</Button>
      </DialogTrigger>
      <DialogContent
        side="end"
        title="New page test"
        description="Records and measures a test. It does not change the page or split visitors."
      >
        <NewTestForm {...props} busy={busy} setBusy={setBusy} />
      </DialogContent>
    </Dialog>
  );
}
