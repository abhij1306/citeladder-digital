import { randomUUID } from "node:crypto";
import { adTraits, adUtm, copyNote, COPY_FIELDS, LIMITS, preScore, withUtm, type CopyField } from "@citeladder/core";
import { creativeHistory, draftChoices, resultKindOf, type DraftCampaign, type NewAdItem } from "@citeladder/db";
import type { DraftScope } from "./ad-draft-api";
import { critiqueOf } from "./ad-drafts";

export type AdContent = Readonly<Record<CopyField, string>> & {
  readonly id?: string;
  readonly assetId: string;
  readonly campaignRef: string;
  readonly adSetRef: string;
  readonly adSetName: string | null;
  readonly url: string;
};

export type ItemMaker = {
  readonly campaigns: readonly DraftCampaign[];
  readonly make: (content: AdContent) => NewAdItem | null;
};

export async function itemMaker({ db, client, draft }: DraftScope): Promise<ItemMaker> {
  const result = resultKindOf(client.businessModel);
  const kindOf = new Map(draft.assets.map((asset) => [asset.id, asset.kind]));
  const [history, { campaigns }] = await Promise.all([
    creativeHistory(db, { clientId: client.id, timeZone: client.timeZone, at: new Date(), result }),
    draftChoices(db, client.id),
  ]);
  const written = (field: CopyField, text: string) =>
    draft.copy?.[field].find((variant) => variant.text === text)?.note ?? null;
  const make = (content: AdContent): NewAdItem | null => {
    const id = content.id ?? randomUUID();
    const campaign = campaigns.find((row) => row.ref === content.campaignRef);
    const utm = adUtm({
      utmCampaign: campaign?.utmCampaign ?? content.campaignRef.replace(":", "-"),
      content: `ad-${id}`,
    });
    const url = withUtm(content.url, utm);
    if (Buffer.byteLength(url) > LIMITS.externalTextBytes) return null;
    return {
      id,
      assetId: content.assetId,
      campaignRef: content.campaignRef,
      adSetRef: content.adSetRef,
      adSetName: content.adSetName,
      primaryText: content.primary_text,
      headline: content.headline,
      description: content.description,
      url,
      utm,
      score: preScore({
        history,
        result,
        traits: adTraits({
          format: kindOf.get(content.assetId) ?? "",
          title: content.headline,
          body: content.primary_text,
        }),
      }),
      critique: critiqueOf([
        ...COPY_FIELDS.map((field) => written(field, content[field])),
        ...COPY_FIELDS.map((field) => copyNote(field, content[field])),
      ]),
    };
  };
  return { campaigns, make };
}
