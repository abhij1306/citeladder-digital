"use client";

import { COPY_FIELD_NAMES, COPY_FIELDS, LIMITS, type CopyField, type CopyVariants } from "@citeladder/core";
import { Button, Choice, Field, SelectField, Text } from "@citeladder/ui";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { z } from "zod";
import { copyOutcomeSchema, formText, generateOutcomeSchema } from "@/lib/ad-drafts";
import { failureText, notSentText, postJson, sendJson, type Answer } from "@/lib/send-json";

type Scope = { readonly clientId: string; readonly draftId: string };

const base = (scope: Scope) => `/api/c/${scope.clientId}/ad-drafts/${scope.draftId}`;
const NOT_SENT = "The request was not sent. Check your connection and try again.";

function Said({ text, alert }: Readonly<{ text: string | null; alert: boolean }>) {
  if (text === null) return null;
  return (
    <Text as="p" role={alert ? "alert" : "status"} className={alert ? "m-0 text-negative" : "m-0"}>
      {text}
    </Text>
  );
}

type Message = { readonly text: string; readonly alert: boolean } | null;

function copyMessage(answer: Answer<z.output<typeof copyOutcomeSchema>>): Message {
  if (answer.kind !== "ok") return { text: notSentText(answer, NOT_SENT), alert: true };
  const { outcome } = answer.data;
  if (outcome.kind === "failed") return { text: outcome.reason, alert: true };
  return outcome.kind === "pending"
    ? { text: "The copy is still being written. Reload the page in a minute.", alert: false }
    : null;
}

export function WriteCopy({ scope, again }: Readonly<{ scope: Scope; again: boolean }>) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const write = async () => {
    setBusy(true);
    setMessage(null);
    const answer = await postJson(`${base(scope)}/copy`, {}, copyOutcomeSchema);
    setBusy(false);
    setMessage(copyMessage(answer));
    router.refresh();
  };
  const idle = again ? "Write new variants" : "Write copy with AI";
  return (
    <div className="flex flex-col items-start gap-2">
      <Button variant={again ? "secondary" : "primary"} disabled={busy} onClick={write}>
        {busy ? "Writing copy" : idle}
      </Button>
      <Said text={message?.text ?? null} alert={message?.alert ?? false} />
    </div>
  );
}

function generateMessage(answer: Answer<z.output<typeof generateOutcomeSchema>>): Message {
  if (answer.kind !== "ok") return { text: notSentText(answer, NOT_SENT), alert: true };
  const { outcome } = answer.data;
  switch (outcome.kind) {
    case "generated":
      return {
        text:
          outcome.assets === 1
            ? "1 candidate arrived. Accept it to use it."
            : `${outcome.assets} candidates arrived. Accept the ones to use.`,
        alert: false,
      };
    case "pending":
      return null;
    case "off":
      return { text: "No generator is connected for this install.", alert: true };
    case "capped":
      return { text: outcome.reason, alert: true };
    case "refused":
    case "failed":
      return null;
    default: {
      const unreachable: never = outcome;
      return unreachable;
    }
  }
}

const PICTURES = "Start from a photo of the product to show the real one.";
const NO_PICTURES = "To start from a real product photo, add one to this draft and accept it first.";

type GenerateProps = {
  readonly scope: Scope;
  readonly disabled: string | null;
  readonly video: string | null;
  readonly pictures: readonly VisualOption[];
};

export function Generate({ scope, disabled, video, pictures }: Readonly<GenerateProps>) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const generate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const picture = formText(form, "start_asset_id");
    const body = { note: formText(form, "note"), start_asset_id: picture === "" ? null : picture };
    setBusy(true);
    setMessage(null);
    const answer = await postJson(`${base(scope)}/generate`, body, generateOutcomeSchema);
    setBusy(false);
    setMessage(generateMessage(answer));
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
          disabled ?? "AI writes the prompt from the brief. Prompts naming people, brands or characters are refused."
        }
        disabled={disabled !== null}
      />
      {video === null || pictures.length === 0 ? null : (
        <SelectField
          id="generate-start"
          name="start_asset_id"
          label="Start from a picture"
          aria-describedby="generate-start-help"
          defaultValue=""
          disabled={disabled !== null}
        >
          <option value="">No picture, words only</option>
          {pictures.map((picture) => (
            <option key={picture.id} value={picture.id}>
              {picture.label}
            </option>
          ))}
        </SelectField>
      )}
      {video === null ? null : (
        <Text as="p" id="generate-start-help" variant="caption" tone="secondary" className="m-0">
          {`${video} ${pictures.length === 0 ? NO_PICTURES : PICTURES}`}
        </Text>
      )}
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

const UNLAUNCHABLE = "An ad uses a video with no cover image, or an ad set has more ads than Meta allows (50).";

function adCount(count: number): string {
  return count === 1 ? "1 ad" : `${count} ads`;
}

export function RemoveAd({ scope, itemId, headline }: Readonly<{ scope: Scope; itemId: string; headline: string }>) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const remove = async () => {
    setBusy(true);
    setMessage(null);
    const result = await sendJson({ url: `${base(scope)}/items/${itemId}`, method: "POST", body: { remove: true } });
    setBusy(false);
    if (result.kind === "ok") router.refresh();
    else setMessage(failureText(result));
  };
  return (
    <div className="flex flex-col items-start gap-1">
      <Button size="sm" variant="ghost" disabled={busy} onClick={remove} aria-label={`Remove the ad ${headline}`}>
        Remove
      </Button>
      <Said text={message} alert />
    </div>
  );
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
