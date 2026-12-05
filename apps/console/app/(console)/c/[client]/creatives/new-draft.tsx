"use client";

import { AD_PLACEMENTS, LIMITS, PLACEMENT_NAMES, type AdPlacement } from "@citeladder/core";
import type { DraftCampaign, DraftProduct } from "@citeladder/db";
import {
  Button,
  Choice,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTrigger,
  Field,
  Menu,
  MenuContent,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
  Text,
  TextAreaField,
} from "@citeladder/ui";
import { ChevronDown } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { draftCreatedSchema, formText } from "@/lib/ad-drafts";

export type NewDraftProps = {
  readonly clientId: string;
  readonly campaigns: readonly DraftCampaign[];
  readonly products: readonly DraftProduct[];
  readonly brief?: string;
  readonly briefActionId?: string;
  readonly variant?: "primary" | "secondary";
};

const NONE = "";

function Pick({
  label,
  value,
  options,
  onChange,
}: Readonly<{
  label: string;
  value: string;
  options: readonly { readonly value: string; readonly label: string }[];
  onChange: (value: string) => void;
}>) {
  const chosen = options.find((option) => option.value === value)?.label ?? "Not set";
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Text variant="label">{label}</Text>
      <Menu>
        <MenuTrigger asChild>
          <Button aria-label={`${label}: ${chosen}`} className="w-full min-w-0 justify-between">
            <span className="min-w-0 truncate">{chosen}</span>
            <ChevronDown aria-hidden />
          </Button>
        </MenuTrigger>
        <MenuContent align="start">
          <MenuRadioGroup value={value} onValueChange={onChange}>
            {options.map((option) => (
              <MenuRadioItem key={option.value} value={option.value}>
                {option.label}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuContent>
      </Menu>
    </div>
  );
}

type Errors = { readonly brief?: string; readonly campaign?: string; readonly adSet?: string; readonly send?: string };

function DraftForm({ clientId, campaigns, products, brief, briefActionId }: Readonly<NewDraftProps>) {
  const router = useRouter();
  const [campaign, setCampaign] = useState(campaigns[0]?.ref ?? NONE);
  const [product, setProduct] = useState(NONE);
  const [placement, setPlacement] = useState<AdPlacement>("automatic");
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = formText(form, "brief").trim();
    const adSet = formText(form, "ad_set_id").trim();
    const found: Errors = {
      ...(text === "" ? { brief: "Write what the ads should say and to whom." } : {}),
      ...(campaign === NONE ? { campaign: "Pick the Meta campaign the ads run in." } : {}),
      ...(/^\d{1,30}$/.test(adSet) ? {} : { adSet: "Enter the Meta ad set id, digits only." }),
    };
    setErrors(found);
    if (Object.keys(found).length > 0) {
      event.currentTarget.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
      return;
    }
    setBusy(true);
    const response = await fetch(`/api/c/${clientId}/ad-drafts`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        brief: text,
        product_id: product === NONE ? null : product,
        campaign_ref: campaign,
        ad_set_id: adSet,
        placement,
        brief_action_id: briefActionId ?? null,
      }),
    }).catch(() => null);
    const created = draftCreatedSchema.safeParse(await response?.json().catch(() => undefined));
    if (response?.ok === true && created.success) {
      router.push(`/c/${clientId}/creatives/drafts/${created.data.id}`);
      return;
    }
    setBusy(false);
    setErrors({ send: "The draft was not saved. Check your connection and try again." });
  };
  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-4">
      <TextAreaField
        id="draft-brief"
        name="brief"
        label="Brief"
        defaultValue={brief}
        rows={4}
        maxLength={LIMITS.adBriefChars}
        error={errors.brief}
      />
      <Pick
        label="Product"
        value={product}
        onChange={setProduct}
        options={[
          { value: NONE, label: "No single product" },
          ...products.map((row) => ({ value: row.id, label: row.title })),
        ]}
      />
      <Pick
        label="Meta campaign"
        value={campaign}
        onChange={setCampaign}
        options={campaigns.map((row) => ({ value: row.ref, label: row.name }))}
      />
      {errors.campaign === undefined ? null : (
        <Text as="p" variant="caption" className="m-0 -mt-3 text-negative">
          {errors.campaign}
        </Text>
      )}
      <Field id="draft-ad-set" name="ad_set_id" label="Ad set id" inputMode="numeric" error={errors.adSet} />
      <fieldset className="m-0 flex flex-col gap-1 border-0 p-0">
        <Text as="legend" variant="label" className="mb-1">
          Placement
        </Text>
        <div className="flex flex-wrap gap-x-4">
          {AD_PLACEMENTS.map((value) => (
            <Choice
              key={value}
              name="placement"
              value={value}
              label={PLACEMENT_NAMES[value]}
              checked={placement === value}
              onChange={() => setPlacement(value)}
            />
          ))}
        </div>
      </fieldset>
      {errors.send === undefined ? null : (
        <Text as="p" role="alert" className="m-0 text-negative">
          {errors.send}
        </Text>
      )}
      <div className="flex justify-end gap-2">
        <DialogClose asChild>
          <Button variant="ghost">Cancel</Button>
        </DialogClose>
        <Button type="submit" variant="primary" disabled={busy}>
          Create draft
        </Button>
      </div>
    </form>
  );
}

export function NewDraft(props: Readonly<NewDraftProps>) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant={props.variant ?? "secondary"}>New ad draft</Button>
      </DialogTrigger>
      <DialogContent
        title="New ad draft"
        description="Claude writes the copy from this brief. Ads are created paused and launch only after approval."
      >
        <DraftForm {...props} />
      </DialogContent>
    </Dialog>
  );
}
