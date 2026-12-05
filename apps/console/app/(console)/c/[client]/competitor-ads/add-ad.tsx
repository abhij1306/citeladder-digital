"use client";

import { COMPETITOR_AD_FORMATS, COMPETITOR_AD_PLATFORMS } from "@citeladder/core";
import {
  Button,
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
import { FORMAT_LABELS, PLATFORM_LABELS } from "@/lib/competitor-labels";

type Competitor = { readonly id: string; readonly name: string };

const FIELD_ERRORS: Readonly<Record<string, string>> = {
  competitorId: "Choose a competitor.",
  adUrl: "Paste the full Ad Library or ad link, starting with https://.",
  platform: "Choose where the ad ran.",
  format: "Choose a format.",
  startDate: "Enter the start date the library shows. It cannot be after today.",
  copyText: "The copy is too long. Paste the first part only.",
  landingUrl: "Paste the full landing page link, starting with https://.",
  asset: "Upload a PNG, JPEG, WebP, GIF, MP4 or WebM file of 25 MB or less.",
};
const DUPLICATE = "This ad is already in the library.";
const FIELD_ORDER = Object.keys(FIELD_ERRORS);

const answerSchema = z.union([
  z.object({
    tagging: z.enum(["queued", "unconfirmed", "unavailable", "no_copy"]),
    asset: z.enum(["saved", "failed", "none"]),
  }),
  z.object({ error: z.object({ code: z.string(), fields: z.array(z.string()).default([]) }) }),
]);

type Outcome =
  | { readonly kind: "idle" }
  | { readonly kind: "invalid"; readonly errors: Readonly<Record<string, string>> }
  | {
      readonly kind: "added";
      readonly tagging: "queued" | "unconfirmed" | "unavailable" | "no_copy";
      readonly assetLost: boolean;
    }
  | { readonly kind: "failed" };

const ADDED: Readonly<Record<Extract<Outcome, { kind: "added" }>["tagging"], string>> = {
  queued: "Ad added. Claude is tagging its angle, offer and hook; the tags show on its card in a minute or two.",
  unconfirmed: "Ad added. The tagging request was not confirmed; if the card stays untagged, the Monday check tags it.",
  unavailable: "Ad added. Tagging is unavailable right now, so the Monday check tags it before it reads the library.",
  no_copy: "Ad added. It has no copy text, so it stays untagged until copy is added.",
};

async function send(clientId: string, form: FormData): Promise<Outcome> {
  try {
    const response = await fetch(`/api/c/${clientId}/competitor-ads`, { method: "POST", body: form });
    const answer = answerSchema.safeParse(await response.json().catch(() => undefined));
    if (!answer.success) return { kind: "failed" };
    if ("tagging" in answer.data) {
      return { kind: "added", tagging: answer.data.tagging, assetLost: answer.data.asset === "failed" };
    }
    const { code, fields } = answer.data.error;
    if (code !== "invalid" && code !== "conflict") return { kind: "failed" };
    const errors = Object.fromEntries(
      fields.map((field) => [field, code === "conflict" ? DUPLICATE : (FIELD_ERRORS[field] ?? "Check this value.")]),
    );
    return { kind: "invalid", errors };
  } catch {
    return { kind: "failed" };
  }
}

function AddAdForm({ clientId, competitors }: Readonly<{ clientId: string; competitors: readonly Competitor[] }>) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>({ kind: "idle" });
  const errors = outcome.kind === "invalid" ? outcome.errors : {};
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    const result = await send(clientId, new FormData(form));
    setBusy(false);
    setOutcome(result);
    if (result.kind === "added") router.refresh();
    if (result.kind === "invalid") {
      const first = FIELD_ORDER.find((field) => result.errors[field] !== undefined);
      if (first !== undefined) form.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
    }
  };
  if (outcome.kind === "added") {
    return (
      <div className="flex flex-col gap-4">
        <Text as="p" role="status" className="m-0">
          {ADDED[outcome.tagging]}
          {outcome.assetLost ? " The file was not saved, so the card shows no image or video." : ""}
        </Text>
        <div className="flex justify-end">
          <DialogClose asChild>
            <Button variant="primary">Done</Button>
          </DialogClose>
        </div>
      </div>
    );
  }
  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-4">
      <Text as="p" variant="caption" tone="secondary" className="m-0">
        Competitor and the ad link are required. Everything else is optional.
      </Text>
      <SelectField
        id="ad-competitor"
        name="competitorId"
        label="Competitor"
        aria-required
        defaultValue=""
        error={errors["competitorId"]}
      >
        <option value="" disabled>
          Choose a competitor
        </option>
        {competitors.map((competitor) => (
          <option key={competitor.id} value={competitor.id}>
            {competitor.name}
          </option>
        ))}
      </SelectField>
      <Field id="ad-url" name="adUrl" type="url" label="Ad Library or ad link" aria-required error={errors["adUrl"]} />
      <div className="grid grid-cols-1 gap-4 min-[480px]:grid-cols-2">
        <SelectField
          id="ad-platform"
          name="platform"
          label="Platform"
          defaultValue="facebook"
          error={errors["platform"]}
        >
          {COMPETITOR_AD_PLATFORMS.map((platform) => (
            <option key={platform} value={platform}>
              {PLATFORM_LABELS[platform]}
            </option>
          ))}
        </SelectField>
        <SelectField id="ad-format" name="format" label="Format" defaultValue="" error={errors["format"]}>
          <option value="">Not sure</option>
          {COMPETITOR_AD_FORMATS.map((format) => (
            <option key={format} value={format}>
              {FORMAT_LABELS[format]}
            </option>
          ))}
        </SelectField>
      </div>
      <Field
        id="ad-start"
        name="startDate"
        type="date"
        label="Start date"
        help="The date the library says the ad started running."
        error={errors["startDate"]}
      />
      <TextAreaField id="ad-copy" name="copyText" label="Copy text" error={errors["copyText"]} />
      <Field id="ad-landing" name="landingUrl" type="url" label="Landing page link" error={errors["landingUrl"]} />
      <Field
        id="ad-asset"
        name="asset"
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm"
        label="Image, video or screenshot"
        className="h-auto py-1"
        error={errors["asset"]}
      />
      {outcome.kind === "failed" ? (
        <Text as="p" role="alert" className="m-0 text-negative">
          The ad was not saved. Check your connection and try again.
        </Text>
      ) : null}
      <div className="flex justify-end gap-2">
        <DialogClose asChild>
          <Button variant="ghost">Cancel</Button>
        </DialogClose>
        <Button type="submit" variant="primary" disabled={busy}>
          Add ad
        </Button>
      </div>
    </form>
  );
}

export function AddAd({ clientId, competitors }: Readonly<{ clientId: string; competitors: readonly Competitor[] }>) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="primary">Add ad</Button>
      </DialogTrigger>
      <DialogContent
        title="Add a competitor ad"
        description="Claude tags the angle, offer and hook from the copy. The ad and its asset stay private to Cube27."
      >
        <AddAdForm clientId={clientId} competitors={competitors} />
      </DialogContent>
    </Dialog>
  );
}
