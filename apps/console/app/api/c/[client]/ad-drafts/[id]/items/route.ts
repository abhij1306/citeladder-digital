import { addAdItems } from "@citeladder/db";
import { NextResponse } from "next/server";
import { problem, readJson } from "@/lib/api";
import { actorOf, draftRequest } from "@/lib/ad-draft-api";
import { addItemSchema } from "@/lib/ad-drafts";
import { itemMaker } from "@/lib/new-ad-items";

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/ad-drafts/[id]/items">) {
  const scoped = await draftRequest(await context.params);
  if (scoped.kind === "denied") return scoped.response;
  const body = await readJson(request, addItemSchema);
  if (body.kind === "denied") return body.response;
  const { db, client, draft } = scoped.scope;
  const { asset_id: assetId, ...content } = body.data;
  const { make } = await itemMaker(scoped.scope);
  const known = draft.items.find((item) => item.adSetRef === draft.adSetRef && item.adSetName !== null);
  const item = make({
    ...content,
    assetId,
    campaignRef: draft.campaignRef,
    adSetRef: draft.adSetRef,
    adSetName: known?.adSetName ?? null,
  });
  if (item === null) return problem("invalid", ["url"]);
  const outcome = await addAdItems(db, {
    clientId: client.id,
    draftId: draft.id,
    actor: actorOf(scoped.scope),
    items: [item],
    replace: false,
  });
  switch (outcome) {
    case "added":
      return NextResponse.json({ outcome, id: item.id }, { status: 201 });
    case "not_found":
      return problem("not_found");
    case "full":
    case "ad_set_full":
    case "sent_before":
      return problem("conflict");
    case "asset_not_ready":
      return problem("invalid", ["asset_id"]);
    default: {
      const unreachable: never = outcome;
      return unreachable;
    }
  }
}
