"use client";

import { COPY_FIELD_NAMES, COPY_FIELDS, LIMITS, type CopyField, type CopyVariants } from "@citeladder/core";
import { Button, Choice, Field, Text } from "@citeladder/ui";
import { useRouter } from "next/navigation";
import { useState, type ChangeEvent, type FormEvent } from "react";
import type { z } from "zod";
import { copyOutcomeSchema, formText, generateOutcomeSchema } from "@/lib/ad-drafts";
import { failureText, sendJson } from "@/lib/send-json";

type Scope = { readonly clientId: string; readonly draftId: string };

const base = (scope: Scope) => `/api/c/${scope.clientId}/ad-drafts/${scope.draftId}`;
const NOT_SENT = "The request was not sent. Check your connection and try again.";

async function postFor<S extends z.ZodType>(url: string, body: unknown, schema: S): Promise<z.output<S> | null> {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const parsed = schema.safeParse(await response.json().catch(() => undefined));
    return response.ok && parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function Said({ text, alert }: Readonly<{ text: string | null; alert: boolean }>) {
  if (text === null) return null;
  return (
    <Text as="p" role={alert ? "alert" : "status"} className={alert ? "m-0 text-negative" : "m-0"}>
      {text}
    </Text>
  );
}

type Message = { readonly text: string; readonly alert: boolean } | null;

export function WriteCopy({ scope, again }: Readonly<{ scope: Scope; again: boolean }>) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const write = async () => {
    setBusy(true);
    setMessage(null);
    const answer = await postFor(`${base(scope)}/copy`, {}, copyOutcomeSchema);
    setBusy(false);
    const outcome = answer?.outcome;
    if (outcome?.kind === "failed") setMessage({ text: outcome.reason, alert: true });
    else if (outcome?.kind === "pending")
      setMessage({ text: "Claude is still writing. Reload the page in a minute.", alert: false });
    else if (outcome === undefined) setMessage({ text: NOT_SENT, alert: true });
    router.refresh();
  };
  const idle = again ? "Write new variants" : "Write copy with Claude";
  return (
    <div className="flex flex-col items-start gap-2">
      <Button variant={again ? "secondary" : "primary"} disabled={busy} onClick={write}>
        {busy ? "Writing copy" : idle}
      </Button>
      <Said text={message?.text ?? null} alert={message?.alert ?? false} />
    </div>
  );
}

const ACCEPTED_TYPES = "image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm";

function base64Of(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunk = 0x8000;
  const parts: string[] = [];
  for (let start = 0; start < bytes.length; start += chunk) {
    parts.push(String.fromCodePoint(...bytes.subarray(start, start + chunk)));
  }
  return btoa(parts.join(""));
}

export function UploadVisual({ scope }: Readonly<{ scope: Scope }>) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const upload = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (file === undefined) return;
    if (file.size > LIMITS.adAssetBytes) {
      setMessage(`The file is over ${LIMITS.adAssetBytes / 1_048_576} MB. Export a smaller one.`);
      return;
    }
    setBusy(true);
    setMessage(null);
    const result = await sendJson({
      url: `${base(scope)}/assets`,
      method: "POST",
      body: { content_type: file.type, data: base64Of(await file.arrayBuffer()) },
    });
    setBusy(false);
    input.value = "";
    if (result.kind === "ok") router.refresh();
    else setMessage(failureText(result));
  };
  return (
    <div className="flex flex-col items-start gap-2">
      <label className="relative inline-flex">
        <span className="sr-only">Upload a visual</span>
        <input
          type="file"
          accept={ACCEPTED_TYPES}
          disabled={busy}
          onChange={upload}
          className="peer absolute inset-0 cursor-pointer opacity-0 disabled:cursor-default"
        />
        <span
          aria-hidden
          className="pointer-events-none inline-flex h-8 items-center rounded-md bg-card px-3 text-sm leading-5 font-medium text-foreground shadow-control peer-hover:bg-muted peer-focus-visible:outline-2 peer-focus-visible:outline-ring"
        >
          {busy ? "Uploading" : "Upload visual"}
        </span>
      </label>
      <Said text={message} alert />
    </div>
  );
}

function generateMessage(outcome: z.output<typeof generateOutcomeSchema>["outcome"] | undefined): Message {
  switch (outcome?.kind) {
    case undefined:
      return { text: NOT_SENT, alert: true };
    case "generated":
      return {
        text:
          outcome.assets === 1
            ? "1 candidate arrived. Accept it to use it."
            : `${outcome.assets} candidates arrived. Accept the ones to use.`,
        alert: false,
      };
    case "pending":
      return { text: "The generator is still working. Reload the page in a minute.", alert: false };
    case "off":
      return { text: "No generator is connected for this install.", alert: true };
    case "capped":
    case "refused":
    case "failed":
      return { text: outcome.reason, alert: true };
    default: {
      const unreachable: never = outcome;
      return unreachable;
    }
  }
}

export function Generate({ scope, disabled }: Readonly<{ scope: Scope; disabled: string | null }>) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const generate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const note = formText(new FormData(event.currentTarget), "note");
    setBusy(true);
    setMessage(null);
    const answer = await postFor(`${base(scope)}/generate`, { note }, generateOutcomeSchema);
    setBusy(false);
    setMessage(generateMessage(answer?.outcome));
    router.refresh();
  };
  return (
    <form onSubmit={generate} className="flex w-full max-w-[640px] min-w-0 flex-col gap-2">
      <Field
        id="generate-note"
        name="note"
        label="Direction for the prompt"
        maxLength={LIMITS.adPromptNoteChars}
        help={
          disabled ??
          "Claude writes the prompt from the brief. Prompts naming people, brands or characters are refused."
        }
        disabled={disabled !== null}
      />
      <div>
        <Button type="submit" disabled={busy || disabled !== null}>
          {busy ? "Generating" : "Generate"}
        </Button>
      </div>
      <Said text={message?.text ?? null} alert={message?.alert ?? false} />
    </form>
  );
}

export function AssetDecision({ scope, assetId }: Readonly<{ scope: Scope; assetId: string }>) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const decide = async (decision: "accept" | "discard") => {
    setBusy(true);
    setMessage(null);
    const result = await sendJson({ url: `${base(scope)}/assets/${assetId}`, method: "POST", body: { decision } });
    setBusy(false);
    if (result.kind === "ok") router.refresh();
    else setMessage(failureText(result));
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-2">
        <Button size="sm" disabled={busy} onClick={() => decide("accept")}>
          Accept
        </Button>
        <Button size="sm" disabled={busy} onClick={() => decide("discard")}>
          Discard
        </Button>
      </div>
      <Said text={message} alert />
    </div>
  );
}

export type VisualOption = { readonly id: string; readonly label: string };

function CopyChoices({ field, copy }: Readonly<{ field: CopyField; copy: CopyVariants }>) {
  return (
    <fieldset className="m-0 flex min-w-0 flex-col border-0 p-0">
      <Text as="legend" variant="label" className="mb-1">
        {COPY_FIELD_NAMES[field]}
      </Text>
      {copy[field].map((variant, index) => (
        <Choice
          key={`${field}-${variant.text}`}
          name={field}
          value={variant.text}
          defaultChecked={index === 0}
          label={variant.text}
          className="h-auto min-h-8 py-1 [&>input]:self-start [&>input]:mt-0.5"
        />
      ))}
    </fieldset>
  );
}

export function AddAd({
  scope,
  copy,
  visuals,
  defaultUrl,
}: Readonly<{ scope: Scope; copy: CopyVariants; visuals: readonly VisualOption[]; defaultUrl: string }>) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const [message, setMessage] = useState<string | null>(null);
  const add = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const url = formText(form, "url").trim();
    if (!/^https?:\/\/\S+$/.test(url)) {
      setError("Enter the full product page address, starting with https://.");
      event.currentTarget.querySelector<HTMLInputElement>("#ad-url")?.focus();
      return;
    }
    setError(undefined);
    setBusy(true);
    const result = await sendJson({
      url: `${base(scope)}/items`,
      method: "POST",
      body: {
        asset_id: form.get("asset_id"),
        ...Object.fromEntries(COPY_FIELDS.map((field) => [field, form.get(field)])),
        url,
      },
    });
    setBusy(false);
    if (result.kind === "ok") {
      setMessage(null);
      router.refresh();
    } else setMessage(failureText(result));
  };
  return (
    <form noValidate onSubmit={add} className="flex min-w-0 flex-col gap-4">
      <fieldset className="m-0 flex min-w-0 flex-col border-0 p-0">
        <Text as="legend" variant="label" className="mb-1">
          Visual
        </Text>
        <div className="flex flex-wrap gap-x-4">
          {visuals.map((visual, index) => (
            <Choice
              key={visual.id}
              name="asset_id"
              value={visual.id}
              defaultChecked={index === 0}
              label={visual.label}
            />
          ))}
        </div>
      </fieldset>
      <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-3">
        {COPY_FIELDS.map((field) => (
          <CopyChoices key={field} field={field} copy={copy} />
        ))}
      </div>
      <div className="w-full max-w-[640px]">
        <Field
          id="ad-url"
          name="url"
          label="Destination URL"
          type="url"
          defaultValue={defaultUrl}
          help="UTM tags are added so revenue truth can match the orders."
          error={error}
        />
      </div>
      <Said text={message} alert />
      <div>
        <Button type="submit" variant="primary" disabled={busy}>
          Add ad
        </Button>
      </div>
    </form>
  );
}

const UNLAUNCHABLE =
  "Only ads with an accepted image can launch from a draft. Launch video ads by hand in Ads Manager.";

function adCount(count: number): string {
  return count === 1 ? "1 ad" : `${count} ads`;
}

export function SendForApproval({ scope, count }: Readonly<{ scope: Scope; count: number }>) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const send = async () => {
    setBusy(true);
    setMessage(null);
    const result = await sendJson({ url: `${base(scope)}/submit`, method: "POST", body: {} });
    setBusy(false);
    if (result.kind === "ok") router.refresh();
    else if (result.kind === "rejected" && result.code === "invalid") setMessage(UNLAUNCHABLE);
    else setMessage(failureText(result));
  };
  return (
    <div className="flex flex-col items-end gap-2">
      <Button variant="primary" disabled={busy} onClick={send}>
        {busy ? "Sending" : `Send ${adCount(count)} for approval`}
      </Button>
      <Said text={message} alert />
    </div>
  );
}
