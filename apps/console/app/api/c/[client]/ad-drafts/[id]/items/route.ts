import { randomUUID } from "node:crypto";
import { adUtm, copyNote, LIMITS, preScore, withUtm, type CopyField } from "@citeladder/core";
import { addAdItem, adHistory, draftChoices } from "@citeladder/db";
import { NextResponse } from "next/server";
import { problem, readJson } from "@/lib/api";
import { actorOf, draftRequest } from "@/lib/ad-draft-api";
import { addItemSchema, critiqueOf } from "@/lib/ad-drafts";

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/ad-drafts/[id]/items">) {
  const scoped = await draftRequest(await context.params);
  if (scoped.kind === "denied") return scoped.response;
  const body = await readJson(request, addItemSchema);
  if (body.kind === "denied") return body.response;
  const { db, client, draft } = scoped.scope;
  const item = body.data;
  const note = (field: CopyField, text: string) =>
    draft.copy?.[field].find((variant) => variant.text === text)?.note ?? null;
  const [history, choices] = await Promise.all([
    adHistory(db, { clientId: client.id, timeZone: client.timeZone, at: new Date() }),
    draftChoices(db, client.id),
  ]);
  const campaign = choices.campaigns.find((row) => row.ref === draft.campaignRef);
  const id = randomUUID();
  const utm = adUtm({
    utmCampaign: campaign?.utmCampaign ?? draft.campaignRef.replace(":", "-"),
    content: `ad-${id}`,
  });
  const url = withUtm(item.url, utm);
  if (Buffer.byteLength(url) > LIMITS.externalTextBytes) return problem("invalid", ["url"]);
  const outcome = await addAdItem(db, {
    clientId: client.id,
    draftId: draft.id,
    actor: actorOf(scoped.scope),
    item: {
      id,
      assetId: item.asset_id,
      primaryText: item.primary_text,
      headline: item.headline,
      description: item.description,
      url,
      utm,
      score: preScore({
        history,
        campaign: draft.campaignRef,
        copy: { primaryText: item.primary_text, headline: item.headline },
      }),
      critique: critiqueOf([
        note("primary_text", item.primary_text),
        note("headline", item.headline),
        note("description", item.description),
        copyNote("primary_text", item.primary_text),
        copyNote("headline", item.headline),
      ]),
    },
  });
  switch (outcome) {
    case "added":
      return NextResponse.json({ outcome, id }, { status: 201 });
    case "not_found":
      return problem("not_found");
    case "full":
      return problem("conflict");
    case "asset_not_ready":
      return problem("invalid", ["asset_id"]);
    default: {
      const unreachable: never = outcome;
      return unreachable;
    }
  }
}
