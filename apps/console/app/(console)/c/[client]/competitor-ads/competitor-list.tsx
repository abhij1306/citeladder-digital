"use client";

import { LIMITS } from "@citeladder/core";
import { Button, Dialog, DialogClose, DialogContent, DialogTrigger, Field, Text } from "@citeladder/ui";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { googleAdsUrl, metaAdLibraryUrl, type Competitor } from "@/lib/competitor-links";
import { failureText, sendJson } from "@/lib/send-json";

const FIELDS = ["name", "facebookPage", "website", "instagram"] as const;
type FieldName = (typeof FIELDS)[number];
type Errors = Readonly<Partial<Record<FieldName, string>>>;

const FIELD_ERRORS: Readonly<Record<FieldName, string>> = {
  name: `Enter the brand name, up to ${LIMITS.competitorNameChars} characters.`,
  facebookPage: "Paste an Ad Library link that contains view_all_page_id, or the numeric page ID.",
  instagram: "Enter a handle such as @brand, or the profile link.",
  website: "Enter a web address such as brand.com.",
};
const NAME_TAKEN = "This client already has a competitor with this name.";

type View =
  | { readonly kind: "list"; readonly saved: string | null }
  | { readonly kind: "form"; readonly competitor: Competitor | null };

function AdsLink({ href, label, name }: Readonly<{ href: string; label: string; name: string }>) {
  return (
    <Text
      as="a"
      variant="label"
      href={href}
      target="_blank"
      rel="noreferrer"
      aria-label={`${label} for ${name}`}
      className="underline underline-offset-2"
    >
      {label}
    </Text>
  );
}

function CompetitorRow({ competitor, onEdit }: Readonly<{ competitor: Competitor; onEdit: () => void }>) {
  const google = googleAdsUrl(competitor);
  return (
    <li className="flex min-w-0 items-center justify-between gap-3 border-t py-2 first:border-t-0">
      <div className="flex min-w-0 flex-col gap-1">
        <Text variant="label" className="truncate" title={competitor.name}>
          {competitor.name}
        </Text>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          <AdsLink href={metaAdLibraryUrl(competitor)} label="Meta ads" name={competitor.name} />
          {google === null ? null : <AdsLink href={google} label="Google ads" name={competitor.name} />}
        </div>
      </div>
      <Button aria-label={`Edit ${competitor.name}`} onClick={onEdit} className="shrink-0">
        Edit
      </Button>
    </li>
  );
}

function textOf(data: FormData, field: FieldName): string {
  const value = data.get(field);
  return typeof value === "string" ? value : "";
}

type FormProps = Readonly<{
  clientId: string;
  competitor: Competitor | null;
  backLabel: "Back" | "Cancel";
  onBack: () => void;
  onSaved: (name: string) => void;
}>;

function CompetitorForm({ clientId, competitor, backLabel, onBack, onSaved }: FormProps) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [notice, setNotice] = useState<string | null>(null);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const body = Object.fromEntries(FIELDS.map((field) => [field, textOf(data, field)]));
    setBusy(true);
    const sent = await sendJson({
      url: competitor === null ? `/api/c/${clientId}/competitors` : `/api/c/${clientId}/competitors/${competitor.id}`,
      method: competitor === null ? "POST" : "PATCH",
      body,
    });
    setBusy(false);
    if (sent.kind === "ok") {
      router.refresh();
      onSaved(textOf(data, "name").trim());
      return;
    }
    const rejected = sent.kind === "rejected" ? FIELDS.filter((field) => sent.fields.includes(field)) : [];
    const taken = sent.kind === "rejected" && sent.code === "conflict";
    setErrors(Object.fromEntries(rejected.map((field) => [field, taken ? NAME_TAKEN : FIELD_ERRORS[field]])));
    setNotice(rejected.length === 0 ? failureText(sent) : null);
    form.querySelector<HTMLElement>(`[name="${rejected[0] ?? ""}"]`)?.focus();
  };
  return (
    <form noValidate onSubmit={submit} className="m-0 flex flex-col gap-4">
      <Field
        id="competitor-name"
        name="name"
        label="Brand name"
        aria-required
        autoComplete="off"
        autoFocus
        defaultValue={competitor?.name}
        error={errors.name}
      />
      <Field
        id="competitor-page"
        name="facebookPage"
        label="Ad Library page link or page ID"
        help="Optional. Open the brand's page in the Meta Ad Library and copy the link. Automatic tracking needs it."
        autoComplete="off"
        defaultValue={competitor?.fbPageId ?? ""}
        error={errors.facebookPage}
      />
      <Field
        id="competitor-website"
        name="website"
        label="Website"
        help="Optional. Used to find the brand's Google ads."
        autoComplete="off"
        defaultValue={competitor?.website ?? ""}
        error={errors.website}
      />
      <Field
        id="competitor-instagram"
        name="instagram"
        label="Instagram handle"
        help="Optional."
        autoComplete="off"
        defaultValue={competitor?.igHandle ?? ""}
        error={errors.instagram}
      />
      {notice === null ? null : (
        <Text as="p" role="alert" className="m-0 text-negative">
          {notice}
        </Text>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" disabled={busy} onClick={onBack}>
          {backLabel}
        </Button>
        <Button type="submit" variant="primary" disabled={busy}>
          Save competitor
        </Button>
      </div>
    </form>
  );
}

type ListProps = Readonly<{
  competitors: readonly Competitor[];
  saved: string | null;
  onEdit: (competitor: Competitor | null) => void;
}>;

function CompetitorRows({ competitors, saved, onEdit }: ListProps) {
  return (
    <div className="flex flex-col gap-4">
      {saved === null ? null : (
        <Text as="p" role="status" className="m-0">
          {saved} is saved.
        </Text>
      )}
      <ul aria-label="Competitors" className="m-0 flex list-none flex-col p-0">
        {competitors.map((competitor) => (
          <CompetitorRow key={competitor.id} competitor={competitor} onEdit={() => onEdit(competitor)} />
        ))}
      </ul>
      <div className="flex justify-end gap-2">
        <Button onClick={() => onEdit(null)}>Add competitor</Button>
        <DialogClose asChild>
          <Button variant="primary">Done</Button>
        </DialogClose>
      </div>
    </div>
  );
}

function titleOf(view: View): string {
  if (view.kind === "list") return "Competitors";
  return view.competitor === null ? "Add a competitor" : `Edit ${view.competitor.name}`;
}

export function CompetitorList({
  clientId,
  competitors,
}: Readonly<{ clientId: string; competitors: readonly Competitor[] }>) {
  const empty = competitors.length === 0;
  const first: View = empty ? { kind: "form", competitor: null } : { kind: "list", saved: null };
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>(first);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) setView(first);
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button variant={empty ? "primary" : "secondary"}>{empty ? "Add competitor" : "Competitors"}</Button>
      </DialogTrigger>
      <DialogContent
        title={titleOf(view)}
        description={
          view.kind === "list" ? "Open a brand's live ads, then add the ones worth keeping with Add ad." : undefined
        }
      >
        {view.kind === "list" ? (
          <CompetitorRows
            competitors={competitors}
            saved={view.saved}
            onEdit={(competitor) => setView({ kind: "form", competitor })}
          />
        ) : (
          <CompetitorForm
            clientId={clientId}
            competitor={view.competitor}
            backLabel={empty ? "Cancel" : "Back"}
            onBack={() => (empty ? setOpen(false) : setView(first))}
            onSaved={(name) => setView({ kind: "list", saved: name })}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
