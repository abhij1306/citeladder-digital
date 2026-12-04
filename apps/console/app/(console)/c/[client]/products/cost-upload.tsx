"use client";

import { LIMITS } from "@citeladder/core";
import { Button, Dialog, DialogClose, DialogContent, DialogTrigger, Field, Text } from "@citeladder/ui";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { costResultSchema, type CostProblem } from "@/lib/cost-sheet";
import { formatCount } from "@/lib/insights";

type Stage =
  | { readonly kind: "choosing"; readonly error?: string | undefined; readonly problems: readonly CostProblem[] }
  | { readonly kind: "saved"; readonly updated: number; readonly blank: number };

const CHOOSE = "Choose a CSV file.";
const TOO_BIG = `The file is over ${formatCount(LIMITS.costSheetBytes / 1000)} KB. Split it and upload each part.`;
const NOT_SAVED = "Nothing was saved. Fix these rows and upload the sheet again.";
const FAILED = "The sheet was not sent. Check your connection and try again.";

async function send(url: string, csv: string): Promise<Stage> {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ csv }),
    });
    const parsed = costResultSchema.safeParse(await response.json().catch(() => undefined));
    if (!response.ok || !parsed.success) return { kind: "choosing", error: FAILED, problems: [] };
    const { result } = parsed.data;
    return result.kind === "saved"
      ? { kind: "saved", updated: result.updated, blank: result.blank }
      : { kind: "choosing", error: NOT_SAVED, problems: result.problems };
  } catch {
    return { kind: "choosing", error: FAILED, problems: [] };
  }
}

function fileProblem(file: File | undefined): string | undefined {
  if (file === undefined) return CHOOSE;
  return file.size > LIMITS.costSheetBytes ? TOO_BIG : undefined;
}

function Saved({ updated, blank }: Readonly<{ updated: number; blank: number }>) {
  const skipped = blank === 0 ? "" : ` ${formatCount(blank)} rows had no cost and were left as they were.`;
  return (
    <div className="flex flex-col gap-4">
      <Text as="p" role="status" className="m-0">
        Saved {formatCount(updated)} product costs. Margin after ads uses them from now on.{skipped}
      </Text>
      <div className="flex justify-end">
        <DialogClose asChild>
          <Button variant="primary">Done</Button>
        </DialogClose>
      </div>
    </div>
  );
}

function UploadForm({
  clientId,
  busy,
  setBusy,
}: Readonly<{ clientId: string; busy: boolean; setBusy: (busy: boolean) => void }>) {
  const router = useRouter();
  const [stage, setStage] = useState<Stage>({ kind: "choosing", problems: [] });

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const input = event.currentTarget.querySelector<HTMLInputElement>('input[type="file"]');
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
      .then((text) => send(`/api/c/${clientId}/costs`, text))
      .catch((): Stage => ({ kind: "choosing", error: "The file could not be read. Choose it again.", problems: [] }));
    setBusy(false);
    setStage(next);
    if (next.kind === "saved") router.refresh();
    else input?.focus();
  };

  if (stage.kind === "saved") return <Saved updated={stage.updated} blank={stage.blank} />;
  return (
    <form noValidate onSubmit={submit} className="m-0 flex flex-col gap-4">
      <Field
        id="cost-sheet"
        name="sheet"
        type="file"
        accept=".csv,text/csv"
        label="Cost sheet"
        className="py-1"
        help="Columns product_id and cost_inr; other columns are ignored. Rows with no cost are skipped."
        error={stage.error}
        aria-describedby={stage.problems.length > 0 ? "cost-sheet-problems" : undefined}
      />
      {stage.problems.length > 0 ? (
        <ul id="cost-sheet-problems" className="m-0 flex list-none flex-col gap-1 p-0">
          {stage.problems.map((problem) => (
            <Text
              as="li"
              key={`${problem.row ?? "file"}-${problem.message}`}
              variant="caption"
              className="text-negative"
            >
              {problem.message}
            </Text>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <a
          href={`/api/c/${clientId}/costs`}
          download
          className="text-sm leading-5 text-foreground underline underline-offset-2"
        >
          Download this client&apos;s sheet
        </a>
        <div className="flex gap-2">
          <DialogClose asChild>
            <Button variant="ghost" disabled={busy}>
              Cancel
            </Button>
          </DialogClose>
          <Button type="submit" variant="primary" disabled={busy}>
            Upload
          </Button>
        </div>
      </div>
    </form>
  );
}

export function CostUpload({ clientId }: Readonly<{ clientId: string }>) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(next) => setOpen(busy ? open : next)}>
      <DialogTrigger asChild>
        <Button>Upload cost sheet</Button>
      </DialogTrigger>
      <DialogContent
        title="Upload cost sheet"
        description="Cost price per product in rupees. An uploaded cost replaces Shopify's cost price for that product."
      >
        <UploadForm clientId={clientId} busy={busy} setBusy={setBusy} />
      </DialogContent>
    </Dialog>
  );
}
