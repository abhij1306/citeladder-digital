"use client";

import { LIMITS } from "@citeladder/core";
import { Button, Choice, Dialog, DialogClose, DialogContent, DialogTrigger, Field, Text } from "@citeladder/ui";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { sheetResultSchema, type SheetProblem } from "@/lib/ad-sheet";
import { notSentText, postJson } from "@/lib/send-json";

type Scope = { readonly clientId: string; readonly draftId: string };

type Added = {
  readonly kind: "added";
  readonly ads: number;
  readonly ad_sets: number;
  readonly confirmed: boolean;
};
type Stage =
  | { readonly kind: "choosing"; readonly error?: string | undefined; readonly problems: readonly SheetProblem[] }
  | Added;

const BYTES_PER_KB = 1_000;
const CHOOSE = "Choose a CSV file.";
const MAX_KB = LIMITS.adSheetBytes / BYTES_PER_KB;
const TOO_BIG = `The file is over ${MAX_KB} KB. Split it into two drafts.`;
const NOT_ADDED = "No ads were added. Fix these rows and upload the sheet again.";
const FAILED = "No answer came back. Check your connection and upload the same sheet again: no ad is added twice.";
const UNREADABLE = "The file could not be read. Choose it again.";

const counted = (count: number, word: string) => [count, count === 1 ? word : word + "s"].join(" ");

async function send(
  url: string,
  body: { readonly csv: string; readonly replace: boolean; readonly import_id: string },
): Promise<Stage> {
  const answer = await postJson(url, body, sheetResultSchema);
  if (answer.kind !== "ok") return { kind: "choosing", error: notSentText(answer, FAILED), problems: [] };
  const { result } = answer.data;
  return result.kind === "added" ? result : { kind: "choosing", error: NOT_ADDED, problems: result.problems };
}

function fileProblem(file: File | undefined): string | undefined {
  if (file === undefined) return CHOOSE;
  return file.size > LIMITS.adSheetBytes ? TOO_BIG : undefined;
}

function AddedSummary({ added }: Readonly<{ added: Added }>) {
  return (
    <div className="flex flex-col gap-4">
      <Text as="p" role="status" className="m-0">
        {`Added ${counted(added.ads, "ad")} in ${counted(added.ad_sets, "ad set")}. ${
          added.confirmed
            ? "Meta confirmed every ad set. Nothing is sent to Meta until the launch is approved."
            : "Meta could not be asked about the ad sets, so check them before you send. The launch checks them again before it creates anything."
        }`}
      </Text>
      <div className="flex justify-end">
        <DialogClose asChild>
          <Button variant="primary">Done</Button>
        </DialogClose>
      </div>
    </div>
  );
}

type FormProps = {
  readonly scope: Scope;
  readonly importId: string;
  readonly held: number;
  readonly canReplace: boolean;
  readonly busy: boolean;
  readonly setBusy: (busy: boolean) => void;
};

function SheetForm({ scope, importId, held, canReplace, busy, setBusy }: Readonly<FormProps>) {
  const router = useRouter();
  const [stage, setStage] = useState<Stage>({ kind: "choosing", problems: [] });
  const url = `/api/c/${scope.clientId}/ad-drafts/${scope.draftId}/sheet`;
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const input = event.currentTarget.querySelector<HTMLInputElement>('input[type="file"]');
    const replace = new FormData(event.currentTarget).get("mode") === "replace";
    const file = input?.files?.[0];
    const invalid = fileProblem(file);
    if (invalid !== undefined || file === undefined) {
      setStage({ kind: "choosing", error: invalid, problems: [] });
      input?.focus();
      return;
    }
    setBusy(true);
    const next = await file
      .text()
      .then((csv) => send(url, { csv, replace, import_id: importId }))
      .catch((): Stage => ({ kind: "choosing", error: UNREADABLE, problems: [] }));
    setBusy(false);
    setStage(next);
    if (next.kind === "added") router.refresh();
    else input?.focus();
  };

  if (stage.kind === "added") return <AddedSummary added={stage} />;
  return (
    <form noValidate onSubmit={submit} className="m-0 flex flex-col gap-4">
      <Field
        id="ad-sheet"
        name="sheet"
        type="file"
        accept=".csv,text/csv"
        label="Ad sheet"
        className="py-1"
        help={`One row for each ad, up to ${LIMITS.adDraftItems}. Name each visual by its file name.`}
        error={stage.error}
        aria-describedby={stage.problems.length > 0 ? "ad-sheet-problems" : undefined}
      />
      {stage.problems.length > 0 ? (
        <ul
          id="ad-sheet-problems"
          tabIndex={0}
          aria-label="Rows to fix"
          className="m-0 flex max-h-64 list-none flex-col gap-1 overflow-y-auto p-0"
        >
          {stage.problems.map((problem) => (
            <Text
              as="li"
              key={`${problem.row ?? "file"}-${problem.message}`}
              variant="caption"
              className="[overflow-wrap:anywhere] text-negative"
            >
              {problem.message}
            </Text>
          ))}
        </ul>
      ) : null}
      {held > 0 && canReplace ? (
        <fieldset className="m-0 flex min-w-0 flex-col border-0 p-0">
          <Text as="legend" variant="label" className="mb-1">
            Ads already in this draft
          </Text>
          <Choice name="mode" value="add" defaultChecked label={`Keep the ${counted(held, "ad")} and add these`} />
          <Choice name="mode" value="replace" label={`Replace the ${counted(held, "ad")} with these`} />
        </fieldset>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <a href={url} download className="text-sm leading-5 text-foreground underline underline-offset-2">
          Download a sheet for these visuals
        </a>
        <div className="flex gap-2">
          <DialogClose asChild>
            <Button variant="ghost" disabled={busy}>
              Cancel
            </Button>
          </DialogClose>
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? "Checking the sheet" : "Import ads"}
          </Button>
        </div>
      </div>
    </form>
  );
}

type ImportProps = Pick<FormProps, "scope" | "importId" | "held" | "canReplace">;

export function ImportAds(props: Readonly<ImportProps>) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(next) => setOpen(busy ? open : next)}>
      <DialogTrigger asChild>
        <Button>Import ad sheet</Button>
      </DialogTrigger>
      <DialogContent
        title="Import ad sheet"
        description="Every row is checked first, and Meta is asked about each ad set. If any row has a problem, no ads are added."
      >
        <SheetForm {...props} busy={busy} setBusy={setBusy} />
      </DialogContent>
    </Dialog>
  );
}
