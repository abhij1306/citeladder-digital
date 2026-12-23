"use client";

import { Button, Dialog, DialogClose, DialogContent, DialogTrigger, SelectField, Text } from "@citeladder/ui";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { failureText, sendJson } from "@/lib/send-json";

type MonthChoice = { readonly month: string; readonly title: string };
type NewReportProps = {
  readonly clientId: string;
  readonly months: readonly MonthChoice[];
  readonly suggested: string;
};

function NewReportForm({ clientId, months, suggested }: Readonly<NewReportProps>) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | undefined>();
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const month = new FormData(event.currentTarget).get("month");
    setBusy(true);
    setNotice(undefined);
    const sent = await sendJson({ url: `/api/c/${clientId}/reports`, method: "POST", body: { month } });
    if (sent.kind === "ok") {
      router.push(`/c/${clientId}/reports/${String(month)}`);
      return;
    }
    setBusy(false);
    setNotice(failureText(sent));
  };
  return (
    <form noValidate onSubmit={submit} className="m-0 flex flex-col gap-4">
      <SelectField id="report-month" name="month" label="Month" defaultValue={suggested}>
        {months.map(({ month, title }) => (
          <option key={month} value={month}>
            {title}
          </option>
        ))}
      </SelectField>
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
          Create report
        </Button>
      </div>
    </form>
  );
}

export function NewReport(props: Readonly<NewReportProps>) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="primary">Create report</Button>
      </DialogTrigger>
      <DialogContent title="Create a report" description="It takes the month's numbers as they are now.">
        <NewReportForm {...props} />
      </DialogContent>
    </Dialog>
  );
}
