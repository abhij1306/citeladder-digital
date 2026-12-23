"use client";

import {
  changeableFrom,
  deliverableChangeSchema,
  LIMITS,
  UPLOADABLE_STATUSES,
  USAGE_RIGHTS,
  type AdRights,
  type DeliverableChange,
  type UsageRights,
} from "@citeladder/core";
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  Field,
  SelectField,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Text,
  TextAreaField,
  type BadgeTone,
  textClass,
} from "@citeladder/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ChangeEvent, type ReactNode } from "react";
import { z } from "zod";
import { optionalText, SendForm, textValue, type SendFormProps } from "@/components/send-form";
import { DELIVERABLE_STATUS_VIEW, liveAdsText, rightsText, type DeliverableView } from "@/lib/creators";
import { failureText, sendFile } from "@/lib/send-json";

const ACCEPTED_TYPES = "image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm";
const MAX_MB = LIMITS.adAssetBytes / 1_048_576;

const RIGHTS_NAMES: Readonly<Record<UsageRights["kind"], string>> = {
  none: "No permission recorded",
  organic: "Client's own posts and site only",
  paid_ads: "Paid ads, posts and site",
};

const RIGHTS_TONE: Readonly<Record<AdRights["kind"], BadgeTone>> = {
  not_granted: "neutral",
  not_started: "neutral",
  expired: "negative",
  allowed: "positive",
};

const MESSAGES = {
  post_url: "Paste the full link, starting with https://.",
  posted_on: "Choose the date it went live.",
  feedback: "Say what the creator should change.",
  disclosure_checked: "Tick this once you have checked it.",
  starts_on: "Choose the first day of the permission.",
  ends_on: "Choose a last day on or after the first, or leave it empty.",
  proof: "Say where the permission is written, such as the contract clause.",
};

function rightsTone(ads: AdRights): BadgeTone {
  return ads.kind === "allowed" && ads.expiring ? "warning" : RIGHTS_TONE[ads.kind];
}

export type DraftChoice = { readonly id: string; readonly title: string };

const draftSchema = z.object({ draft_id: z.uuid() });

function UseInAd({ clientId, row, drafts }: Readonly<Panel & { drafts: readonly DraftChoice[] }>) {
  const router = useRouter();
  if (drafts.length === 0) {
    return (
      <Section title="Use in an ad">
        <Text as="p" className="m-0">
          There is no open ad draft for this client. Start one on Creatives, then come back here.
        </Text>
        <Button asChild className="self-start">
          <Link href={`/c/${clientId}/creatives`}>Open Creatives</Link>
        </Button>
      </Section>
    );
  }
  return (
    <Section title="Use in an ad">
      <SendForm
        request={{ url: `/api/c/${clientId}/creator-deliverables/${row.id}/ad`, method: "POST" }}
        schema={draftSchema}
        messages={{ draft_id: "Choose an ad draft." }}
        submitLabel="Add to ad draft"
        onSaved={(id) => router.push(`/c/${clientId}/creatives/drafts/${id}`)}
        read={(form) => ({ draft_id: textValue(form, "draft_id") })}
      >
        {(errors) => (
          <SelectField id="ad-draft" name="draft_id" label="Ad draft" defaultValue="" error={errors["draft_id"]}>
            <option value="" disabled>
              Choose an ad draft
            </option>
            {drafts.map((draft) => (
              <option key={draft.id} value={draft.id}>
                {draft.title}
              </option>
            ))}
          </SelectField>
        )}
      </SendForm>
      <Text as="p" variant="caption" tone="secondary" className="m-0">
        The rights are checked again when the ad is sent for approval and when it launches.
      </Text>
    </Section>
  );
}

type Panel = { readonly clientId: string; readonly row: DeliverableView };

function ChangeForm({
  clientId,
  row,
  ...form
}: Readonly<Panel & Pick<SendFormProps, "read" | "submitLabel" | "children" | "cancel" | "onSaved">>) {
  return (
    <SendForm
      {...form}
      request={{ url: `/api/c/${clientId}/creator-deliverables/${row.id}`, method: "POST" }}
      schema={deliverableChangeSchema}
      messages={MESSAGES}
    />
  );
}

function Section({ title, children }: Readonly<{ title: string; children: ReactNode }>) {
  return (
    <section className="flex min-w-0 flex-col gap-3 border-t pt-4">
      <Text as="h3" variant="subheading" className="m-0">
        {title}
      </Text>
      {children}
    </section>
  );
}

function Upload({ clientId, row }: Readonly<Panel>) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | undefined>(undefined);
  const upload = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (file === undefined) return;
    if (file.size > LIMITS.adAssetBytes) {
      input.value = "";
      setFailed(`The file is over ${MAX_MB} MB. Export a smaller one, or add a link to it.`);
      return;
    }
    setBusy(true);
    const sent = await sendFile(`/api/c/${clientId}/creator-deliverables/${row.id}/file`, file);
    setBusy(false);
    input.value = "";
    setFailed(sent.kind === "ok" ? undefined : failureText(sent));
    if (sent.kind === "ok") router.refresh();
  };
  return (
    <Field
      id="deliverable-file"
      type="file"
      label={busy ? "Uploading" : "Upload the file"}
      help={`Image or video, up to ${MAX_MB} MB. Only an uploaded file can be used in an ad.`}
      accept={ACCEPTED_TYPES}
      disabled={busy}
      onChange={upload}
      error={failed}
      className="h-auto py-1"
    />
  );
}

function SubmitContent({ clientId, row }: Readonly<Panel>) {
  return (
    <Section title={row.status === "submitted" ? "Replace the content" : "Add the content"}>
      <Upload clientId={clientId} row={row} />
      <ChangeForm
        clientId={clientId}
        row={row}
        submitLabel="Add link"
        read={(form) => ({ kind: "submit_link", post_url: textValue(form, "post_url") })}
      >
        {(errors) => (
          <Field id="deliverable-link" name="post_url" type="url" label="Or a link to it" error={errors["post_url"]} />
        )}
      </ChangeForm>
    </Section>
  );
}

function ReviewContent({ clientId, row }: Readonly<Panel>) {
  const [changing, setChanging] = useState(false);
  if (changing) {
    return (
      <Section title="Request changes">
        <ChangeForm
          clientId={clientId}
          row={row}
          submitLabel="Save request"
          cancel={
            <Button variant="ghost" onClick={() => setChanging(false)}>
              Back
            </Button>
          }
          read={(form) => ({ kind: "request_changes", feedback: textValue(form, "feedback") })}
        >
          {(errors) => (
            <>
              <TextAreaField
                id="deliverable-feedback"
                name="feedback"
                label="What should change"
                maxLength={LIMITS.creatorFeedbackChars}
                error={errors["feedback"]}
              />
              <Text as="p" variant="caption" tone="secondary" className="m-0">
                This is saved here. Send it to the creator yourself.
              </Text>
            </>
          )}
        </ChangeForm>
      </Section>
    );
  }
  return (
    <Section title="Review">
      <ChangeForm
        clientId={clientId}
        row={row}
        submitLabel="Approve"
        cancel={<Button onClick={() => setChanging(true)}>Request changes</Button>}
        read={(form) => ({
          kind: "approve",
          disclosure_checked: form.get("disclosure_checked") === "yes",
          seen: { asset_ref: row.assetRef, post_url: row.postUrl },
        })}
      >
        {(errors) => (
          <div className="flex flex-col gap-1">
            <label className={`${textClass("body")} flex min-w-0 items-start gap-2`}>
              <input
                type="checkbox"
                name="disclosure_checked"
                value="yes"
                aria-invalid={errors["disclosure_checked"] === undefined ? undefined : true}
                aria-describedby="disclosure-help"
                className="mt-0.5 size-4 shrink-0 accent-primary"
              />
              I checked that this says it is paid or gifted wherever the creator posts it
            </label>
            <Text
              id="disclosure-help"
              variant="caption"
              tone="secondary"
              className={errors["disclosure_checked"] === undefined ? undefined : "text-negative"}
            >
              {errors["disclosure_checked"] ??
                "India's endorsement rules ask for a clear label that is hard to miss, such as Ad, Sponsored or Collaboration. Gifts count too."}
            </Text>
          </div>
        )}
      </ChangeForm>
    </Section>
  );
}

function MarkPosted({ clientId, row, today }: Readonly<Panel & { today: string }>) {
  return (
    <Section title="Mark as posted">
      <ChangeForm
        clientId={clientId}
        row={row}
        submitLabel="Mark as posted"
        read={(form) => ({
          kind: "post",
          post_url: textValue(form, "post_url"),
          posted_on: textValue(form, "posted_on"),
        })}
      >
        {(errors) => (
          <>
            <Field
              id="deliverable-post"
              name="post_url"
              type="url"
              label="Link to the post"
              error={errors["post_url"]}
            />
            <Field
              id="deliverable-posted-on"
              name="posted_on"
              type="date"
              label="Posted on"
              defaultValue={today}
              error={errors["posted_on"]}
            />
          </>
        )}
      </ChangeForm>
    </Section>
  );
}

const rightsKindSchema = z.enum(USAGE_RIGHTS);

function rightsFrom(form: FormData, kind: UsageRights["kind"]) {
  return kind === "none"
    ? { kind }
    : {
        kind,
        starts_on: textValue(form, "starts_on"),
        ends_on: optionalText(form, "ends_on"),
        proof: textValue(form, "proof"),
      };
}

function Rights({ clientId, row, today }: Readonly<Panel & { today: string }>) {
  const [editing, setEditing] = useState(false);
  const [kind, setKind] = useState(row.rights.kind);
  const { rights } = row;
  const terms = rights.kind === "none" ? null : rights;
  if (!editing) {
    return (
      <Section title="Usage rights">
        <div className="flex min-w-0 flex-col items-start gap-2">
          <Badge tone={rightsTone(row.ads)}>{rightsText(row.ads)}</Badge>
          {row.liveAds.length === 0 ? null : (
            <>
              <Text as="p" className="m-0">
                {`${liveAdsText(row.liveAds.length)} with this content. Pause them in Meta before the rights end.`}
              </Text>
              <ul aria-label="Launched ads with this content" className="m-0 flex list-none flex-col gap-1 p-0">
                {row.liveAds.map((ad) => (
                  <li key={ad.itemId}>
                    <Link
                      href={`/c/${clientId}/creatives/drafts/${ad.draftId}`}
                      className="text-accent underline [overflow-wrap:anywhere]"
                    >
                      {ad.headline}
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
          {terms === null ? null : (
            <Text as="p" tone="secondary" className="m-0 [overflow-wrap:anywhere]">
              {`${RIGHTS_NAMES[terms.kind]}. Proof: ${terms.proof}`}
            </Text>
          )}
          <Button onClick={() => setEditing(true)}>{terms === null ? "Record permission" : "Change rights"}</Button>
        </div>
      </Section>
    );
  }
  return (
    <Section title="Usage rights">
      <ChangeForm
        clientId={clientId}
        row={row}
        submitLabel="Save rights"
        onSaved={() => setEditing(false)}
        cancel={
          <Button variant="ghost" onClick={() => setEditing(false)}>
            Cancel
          </Button>
        }
        read={(form) => ({ kind: "rights", rights: rightsFrom(form, kind) })}
      >
        {(errors) => (
          <>
            <SelectField
              id="rights-kind"
              label="The creator allows"
              value={kind}
              onChange={(event) => setKind(rightsKindSchema.parse(event.currentTarget.value))}
            >
              {USAGE_RIGHTS.map((value) => (
                <option key={value} value={value}>
                  {RIGHTS_NAMES[value]}
                </option>
              ))}
            </SelectField>
            {kind === "none" ? null : (
              <>
                <div className="grid grid-cols-1 gap-4 min-[480px]:grid-cols-2">
                  <Field
                    id="rights-starts"
                    name="starts_on"
                    type="date"
                    label="First day"
                    defaultValue={terms?.starts_on ?? today}
                    error={errors["starts_on"]}
                  />
                  <Field
                    id="rights-ends"
                    name="ends_on"
                    type="date"
                    label="Last day"
                    help="Leave empty only if there is no end date."
                    defaultValue={terms?.ends_on ?? ""}
                    error={errors["ends_on"]}
                  />
                </div>
                <Field
                  id="rights-proof"
                  name="proof"
                  label="Where it is written"
                  maxLength={LIMITS.creatorRightsProofChars}
                  defaultValue={terms?.proof ?? ""}
                  error={errors["proof"]}
                />
              </>
            )}
          </>
        )}
      </ChangeForm>
    </Section>
  );
}

function Preview({ row }: Readonly<{ row: DeliverableView }>) {
  const label = `${row.what} from ${row.creator}`;
  const media = "max-h-80 w-full rounded-md bg-muted object-contain";
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadges row={row} />
        <Text variant="caption" tone="secondary">
          {row.posted === null ? `Due ${row.due}` : `Posted ${row.posted}`}
        </Text>
      </div>
      {row.file?.kind === "image" ? <img src={row.file.src} alt={label} decoding="async" className={media} /> : null}
      {row.file?.kind === "video" ? (
        <video src={row.file.src} controls muted preload="metadata" aria-label={label} className={media} />
      ) : null}
      {row.postUrl === null ? null : (
        <a
          href={row.postUrl}
          target="_blank"
          rel="noreferrer"
          aria-label={`Open the link to the ${label}, in a new tab`}
          className={`${textClass("label")} self-start underline underline-offset-2`}
        >
          Open the link
        </a>
      )}
      {row.file === null && row.postUrl === null ? (
        <Text as="p" tone="secondary" className="m-0">
          No content yet.
        </Text>
      ) : null}
      {row.feedback === null ? null : (
        <Text as="p" className="m-0 [overflow-wrap:anywhere] whitespace-pre-line">
          {`Changes requested: ${row.feedback}`}
        </Text>
      )}
    </div>
  );
}

function StatusBadges({ row }: Readonly<{ row: DeliverableView }>) {
  const view = DELIVERABLE_STATUS_VIEW[row.status];
  return (
    <span className="inline-flex gap-1">
      <Badge tone={view.tone}>{view.word}</Badge>
      {row.late ? <Badge tone="negative">Late</Badge> : null}
    </span>
  );
}

function can(row: DeliverableView, change: DeliverableChange["kind"]): boolean {
  return changeableFrom(change).includes(row.status);
}

const HEADS = ["Creator", "Due", "Status", "Ad rights"] as const;

export function Deliverables({
  clientId,
  rows,
  drafts,
  today,
}: Readonly<{
  clientId: string;
  rows: readonly DeliverableView[];
  drafts: readonly DraftChoice[];
  today: string;
}>) {
  const [openId, setOpenId] = useState<string | null>(null);
  const open = rows.find((row) => row.id === openId);
  return (
    <>
      <Table minWidth={760} label="Deliverables by due date">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead identity className="min-w-40">
              Deliverable
            </TableHead>
            {HEADS.map((head) => (
              <TableHead key={head}>{head}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.id}>
              <TableCell identity>
                <button
                  type="button"
                  onClick={() => setOpenId(row.id)}
                  aria-label={`${row.what} from ${row.creator}`}
                  className="block max-w-full truncate font-medium after:absolute after:inset-0 hover:underline focus-visible:underline"
                >
                  {row.what}
                </button>
              </TableCell>
              <TableCell className="whitespace-nowrap">{row.creator}</TableCell>
              <TableCell className="whitespace-nowrap">{row.due}</TableCell>
              <TableCell>
                <StatusBadges row={row} />
              </TableCell>
              <TableCell>
                <Badge tone={rightsTone(row.ads)}>{rightsText(row.ads)}</Badge>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <Dialog
        open={open !== undefined}
        onOpenChange={(next) => {
          if (!next) setOpenId(null);
        }}
      >
        {open === undefined ? null : (
          <DialogContent side="end" title={`${open.what} from ${open.creator}`}>
            <Preview row={open} />
            {can(open, "approve") ? (
              <ReviewContent key={`${open.assetRef ?? ""} ${open.postUrl ?? ""}`} clientId={clientId} row={open} />
            ) : null}
            {can(open, "post") ? <MarkPosted clientId={clientId} row={open} today={today} /> : null}
            {UPLOADABLE_STATUSES.includes(open.status) ? <SubmitContent clientId={clientId} row={open} /> : null}
            <Rights clientId={clientId} row={open} today={today} />
            {open.usable ? <UseInAd clientId={clientId} row={open} drafts={drafts} /> : null}
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}
