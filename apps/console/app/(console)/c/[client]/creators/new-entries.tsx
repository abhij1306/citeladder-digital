"use client";

import {
  CREATOR_CAMPAIGN_KINDS,
  CREATOR_PLATFORM_NAMES,
  CREATOR_PLATFORMS,
  LIMITS,
  newCreatorCampaignSchema,
  newCreatorSchema,
} from "@citeladder/core";
import type { DraftProduct } from "@citeladder/db";
import { Choice, Field, SelectField, Text, TextAreaField, type ButtonProps } from "@citeladder/ui";
import { useRouter } from "next/navigation";
import { FormDialog, optionalText, textValue } from "@/components/send-form";
import { CAMPAIGN_KIND_NAMES } from "@/lib/creators";

type Variant = { readonly variant?: ButtonProps["variant"] };

const CREATOR_MESSAGES = {
  name: "Enter the creator's name.",
  handle: "Enter the handle without spaces or a link, such as sample.creator.",
  followers: "Enter a whole number, or leave it empty.",
  niche: `Keep this under ${LIMITS.creatorNicheChars} characters.`,
};

const CAMPAIGN_KIND_HELP = {
  influencer: "The creator posts to their own audience.",
  ugc: "The creator makes content for the client to use.",
} as const;

const CAMPAIGN_MESSAGES = {
  name: "Name the campaign.",
  brief: "Write what the creator should show and say.",
  starts_on: "Choose a start date.",
  ends_on: "Choose an end date on or after the start date.",
};

function wholeNumber(text: string | null): number | null {
  if (text === null) return null;
  return /^[\d,]+$/.test(text) ? Number(text.replaceAll(",", "")) : Number.NaN;
}

export function AddCreator({ clientId, variant }: Readonly<{ clientId: string } & Variant>) {
  return (
    <FormDialog
      trigger="Add creator"
      variant={variant}
      title="Add a creator"
      request={{ url: `/api/c/${clientId}/creators`, method: "POST" }}
      schema={newCreatorSchema}
      messages={CREATOR_MESSAGES}
      taken={{ handle: "This creator is already in the list." }}
      submitLabel="Add creator"
      read={(form) => ({
        name: textValue(form, "name"),
        platform: textValue(form, "platform"),
        handle: textValue(form, "handle"),
        followers: wholeNumber(optionalText(form, "followers")),
        niche: optionalText(form, "niche"),
      })}
    >
      {(errors) => (
        <>
          <Field id="creator-name" name="name" label="Name" autoComplete="off" error={errors["name"]} />
          <div className="grid grid-cols-1 gap-4 min-[480px]:grid-cols-2">
            <SelectField id="creator-platform" name="platform" label="Platform" defaultValue="instagram">
              {CREATOR_PLATFORMS.map((platform) => (
                <option key={platform} value={platform}>
                  {CREATOR_PLATFORM_NAMES[platform]}
                </option>
              ))}
            </SelectField>
            <Field id="creator-handle" name="handle" label="Handle" autoComplete="off" error={errors["handle"]} />
          </div>
          <div className="grid grid-cols-1 gap-4 min-[480px]:grid-cols-2">
            <Field
              id="creator-followers"
              name="followers"
              label="Followers (optional)"
              inputMode="numeric"
              error={errors["followers"]}
            />
            <Field id="creator-niche" name="niche" label="Topic (optional)" error={errors["niche"]} />
          </div>
        </>
      )}
    </FormDialog>
  );
}

export function NewCampaign({
  clientId,
  products,
  variant,
}: Readonly<{ clientId: string; products: readonly DraftProduct[] } & Variant>) {
  const router = useRouter();
  return (
    <FormDialog
      trigger="New campaign"
      variant={variant}
      title="New creator campaign"
      request={{ url: `/api/c/${clientId}/creator-campaigns`, method: "POST" }}
      schema={newCreatorCampaignSchema}
      messages={CAMPAIGN_MESSAGES}
      taken={{ name: "Another creator campaign has this name." }}
      submitLabel="Create campaign"
      onSaved={(id) => router.push(`/c/${clientId}/creators/${id}`)}
      read={(form) => ({
        name: textValue(form, "name"),
        kind: textValue(form, "kind"),
        brief: textValue(form, "brief"),
        product_id: optionalText(form, "product_id"),
        starts_on: textValue(form, "starts_on"),
        ends_on: textValue(form, "ends_on"),
      })}
    >
      {(errors) => (
        <>
          <Field id="campaign-name" name="name" label="Name" autoComplete="off" error={errors["name"]} />
          <fieldset className="m-0 flex flex-col gap-1 border-0 p-0">
            <Text as="legend" variant="label" className="mb-1">
              Type
            </Text>
            {CREATOR_CAMPAIGN_KINDS.map((kind) => (
              <Choice
                key={kind}
                name="kind"
                value={kind}
                defaultChecked={kind === "influencer"}
                label={`${CAMPAIGN_KIND_NAMES[kind]}: ${CAMPAIGN_KIND_HELP[kind]}`}
                className="h-auto min-h-8 items-start py-1.5"
              />
            ))}
          </fieldset>
          <TextAreaField
            id="campaign-brief"
            name="brief"
            label="Brief"
            rows={4}
            maxLength={LIMITS.creatorBriefChars}
            error={errors["brief"]}
          />
          <SelectField id="campaign-product" name="product_id" label="Product" defaultValue="">
            <option value="">No single product</option>
            {products.map((product) => (
              <option key={product.id} value={product.id}>
                {product.title}
              </option>
            ))}
          </SelectField>
          <div className="grid grid-cols-1 gap-4 min-[480px]:grid-cols-2">
            <Field
              id="campaign-starts"
              name="starts_on"
              type="date"
              label="Starts"
              help="Codes count from this day."
              error={errors["starts_on"]}
            />
            <Field id="campaign-ends" name="ends_on" type="date" label="Ends" error={errors["ends_on"]} />
          </div>
        </>
      )}
    </FormDialog>
  );
}
