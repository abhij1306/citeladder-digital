"use client";

import { addDays, LIMITS } from "@citeladder/core";
import { Button, Field, SelectField, Text } from "@citeladder/ui";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { formatCount } from "@/lib/insights";
import { reportResultSchema, rejectionText, type ReportOption, type ReportResult } from "@/lib/report-upload";

type Problem = { readonly field: "dates" | "file"; readonly message: string };

type Stage =
  | { readonly kind: "idle"; readonly error?: Problem | undefined }
  | { readonly kind: "sending" }
  | { readonly kind: "done"; readonly result: ReportResult };

type Upload = { readonly channel: string; readonly reportType: string; readonly from: string; readonly last: string };

const FAILED = "The report was not sent. Check your connection and try again.";
const TOO_BIG = `The file is over ${formatCount(LIMITS.reportFileBytes / 1_000_000)} MB. Split the period and upload each part.`;

function problemOf(form: { file: File | undefined; from: string; last: string }): Problem | undefined {
  if (form.from === "" || form.last === "") {
    return { field: "dates", message: "Enter the first and last day the report covers." };
  }
  if (form.last < form.from) return { field: "dates", message: "The last day must be on or after the first day." };
  if (form.file === undefined) return { field: "file", message: "Choose the report's CSV file." };
  return form.file.size > LIMITS.reportFileBytes ? { field: "file", message: TOO_BIG } : undefined;
}

function text(value: FormDataEntryValue | null): string {
  return typeof value === "string" ? value : "";
}

function errorFor(stage: Stage, field: Problem["field"]): string | undefined {
  return stage.kind === "idle" && stage.error?.field === field ? stage.error.message : undefined;
}

async function send(url: string, upload: Upload & { readonly csv: string }): Promise<Stage> {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        channel: upload.channel,
        reportType: upload.reportType,
        periodFrom: upload.from,
        periodTo: addDays(upload.last, 1),
        csv: upload.csv,
      }),
    });
    const parsed = reportResultSchema.safeParse(await response.json().catch(() => undefined));
    if (!response.ok || !parsed.success) return { kind: "idle", error: { field: "file", message: FAILED } };
    return { kind: "done", result: parsed.data.result };
  } catch {
    return { kind: "idle", error: { field: "file", message: FAILED } };
  }
}

function Outcome({ result }: Readonly<{ result: ReportResult }>) {
  if (result.kind === "imported") {
    const replaced = result.replaced ? " It replaced the earlier upload for this period." : "";
    return (
      <Text as="p" role="status" className="m-0">
        Imported {formatCount(result.rowsRead)} rows.{replaced}
      </Text>
    );
  }
  return (
    <div role="alert" className="flex flex-col gap-2">
      <Text as="p" variant="label" className="m-0 text-negative">
        Nothing was imported. {formatCount(result.rowsRejected)} of {formatCount(result.rowsRead)} rows were rejected.
      </Text>
      <ul aria-label="Rejected rows" className="m-0 flex list-none flex-col gap-1 p-0">
        {result.rejections.map((rejection) => (
          <Text as="li" key={`${rejection.row}-${rejection.reason}`} variant="caption" className="text-negative">
            {rejectionText(rejection)}
          </Text>
        ))}
      </ul>
    </div>
  );
}

export function ReportForm({ clientId, options }: Readonly<{ clientId: string; options: readonly ReportOption[] }>) {
  const router = useRouter();
  const [stage, setStage] = useState<Stage>({ kind: "idle" });
  const [chosen, setChosen] = useState(options[0]?.value ?? "");
  const columns = options.find((option) => option.value === chosen)?.columns;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const file = form.get("file");
    const upload = {
      file: file instanceof File && file.size > 0 ? file : undefined,
      from: text(form.get("from")),
      last: text(form.get("last")),
    };
    const problem = problemOf(upload);
    const [channel = "", reportType = ""] = chosen.split(":");
    if (problem !== undefined || upload.file === undefined) {
      setStage({ kind: "idle", error: problem });
      return;
    }
    setStage({ kind: "sending" });
    const next = await upload.file
      .text()
      .then((csv) => send(`/api/c/${clientId}/report-imports`, { channel, reportType, ...upload, csv }))
      .catch((): Stage => ({
        kind: "idle",
        error: { field: "file", message: "The file could not be read. Choose it again." },
      }));
    setStage(next);
    if (next.kind === "done") router.refresh();
  };

  const busy = stage.kind === "sending";
  return (
    <form noValidate onSubmit={submit} className="m-0 flex flex-col gap-4">
      <SelectField id="report-type" label="Report" value={chosen} onChange={(event) => setChosen(event.target.value)}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </SelectField>
      <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
        <Field
          id="report-from"
          name="from"
          type="date"
          label="First day"
          aria-describedby={errorFor(stage, "dates") === undefined ? undefined : "report-last-error"}
        />
        <Field id="report-last" name="last" type="date" label="Last day" error={errorFor(stage, "dates")} />
      </div>
      <Field
        id="report-file"
        name="file"
        type="file"
        accept=".csv,text/csv"
        label="Report file"
        className="py-1"
        help={columns === undefined ? undefined : `Columns: ${columns}.`}
        error={errorFor(stage, "file")}
      />
      {stage.kind === "done" ? <Outcome result={stage.result} /> : null}
      <div className="flex justify-end">
        <Button type="submit" variant="primary" disabled={busy}>
          Upload report
        </Button>
      </div>
    </form>
  );
}
