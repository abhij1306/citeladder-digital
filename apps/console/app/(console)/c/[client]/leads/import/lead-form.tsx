"use client";

import { LEAD_STAGE_NAMES, LEAD_STAGES, LIMITS } from "@citeladder/core";
import { Button, Field, SelectField, Text } from "@citeladder/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { formatCount } from "@/lib/insights";
import { leadResultSchema, stageAnswers, type LeadResult } from "@/lib/lead-upload";
import { rejectionText } from "@/lib/report-upload";
import { notSentText, postJson } from "@/lib/send-json";

type Finished = Exclude<LeadResult, { kind: "unknown_stages" }>;
type State = {
  readonly busy: boolean;
  readonly words: readonly string[];
  readonly missing: readonly string[];
  readonly error?: string;
  readonly result?: Finished;
};

const IDLE: State = { busy: false, words: [], missing: [] };
const FAILED = "The file was not sent. Check your connection and try again.";
const TOO_BIG = `The file is over ${Math.floor(LIMITS.leadFileBytes / 1_000_000)} MB. Export fewer leads and import each part.`;
const HELP =
  "A CSV export with a lead ID, created date and stage. Source, campaign, UTM, value and won date are used when present. Names, phone numbers and emails are not read.";

function chosenFile(form: FormData): File | string {
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return "Choose the CSV file exported from the CRM.";
  return file.size > LIMITS.leadFileBytes ? TOO_BIG : file;
}

function Outcome({ clientId, result }: Readonly<{ clientId: string; result: Finished }>) {
  if (result.kind === "imported") {
    return (
      <Text as="p" role="status" className="m-0">
        Read {formatCount(result.rowsRead)} leads: {formatCount(result.added)} added, {formatCount(result.changed)}{" "}
        changed. <Link href={`/c/${clientId}/leads`}>See leads</Link>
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

function StageQuestions({ words, missing }: Readonly<Pick<State, "words" | "missing">>) {
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
      <Text as="legend" variant="label" className="p-0">
        What do these stages mean?
      </Text>
      <Text as="p" variant="caption" tone="secondary" className="m-0">
        Your answers are kept for the next import.
      </Text>
      <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {words.map((word, index) => (
          <SelectField
            key={word}
            id={`stage-${index}`}
            name={`stage-${index}`}
            label={word}
            defaultValue=""
            error={missing.includes(word) ? "Choose a stage." : undefined}
          >
            <option value="">Choose a stage</option>
            {LEAD_STAGES.map((stage) => (
              <option key={stage} value={stage}>
                {LEAD_STAGE_NAMES[stage]}
              </option>
            ))}
          </SelectField>
        ))}
      </div>
    </fieldset>
  );
}

export function LeadForm({ clientId }: Readonly<{ clientId: string }>) {
  const router = useRouter();
  const [state, setState] = useState<State>(IDLE);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const target = event.currentTarget;
    const form = new FormData(target);
    const { words } = state;
    const file = chosenFile(form);
    if (typeof file === "string") {
      setState({ ...IDLE, words, error: file });
      target.querySelector<HTMLInputElement>('[name="file"]')?.focus();
      return;
    }
    const answers = stageAnswers(
      words,
      new Map(words.map((word, index) => [word, String(form.get(`stage-${index}`))])),
    );
    if (answers.kind === "missing") {
      setState({ ...IDLE, words, missing: answers.words });
      const first = words.findIndex((word) => answers.words.includes(word));
      target.querySelector<HTMLSelectElement>(`[name="stage-${first}"]`)?.focus();
      return;
    }
    setState({ ...IDLE, words, busy: true });
    const csv = await file.text().catch(() => null);
    if (csv === null) {
      setState({ ...IDLE, words, error: "The file could not be read. Choose it again." });
      return;
    }
    const answer = await postJson(`/api/c/${clientId}/lead-imports`, { csv, stages: answers.stages }, leadResultSchema);
    if (answer.kind !== "ok") {
      setState({ ...IDLE, words, error: notSentText(answer, FAILED) });
      return;
    }
    const { result } = answer.data;
    if (result.kind === "unknown_stages") {
      setState({ ...IDLE, words: result.words });
      return;
    }
    setState({ ...IDLE, result });
    router.refresh();
  };

  return (
    <form noValidate onSubmit={submit} className="m-0 flex flex-col gap-4">
      <Field
        id="lead-file"
        name="file"
        type="file"
        accept=".csv,text/csv"
        label="Leads file"
        className="py-1"
        help={HELP}
        error={state.error}
        onChange={() => setState(IDLE)}
      />
      {state.words.length === 0 ? null : <StageQuestions words={state.words} missing={state.missing} />}
      {state.result === undefined ? null : <Outcome clientId={clientId} result={state.result} />}
      <div className="flex justify-end">
        <Button type="submit" variant="primary" disabled={state.busy}>
          Import leads
        </Button>
      </div>
    </form>
  );
}
