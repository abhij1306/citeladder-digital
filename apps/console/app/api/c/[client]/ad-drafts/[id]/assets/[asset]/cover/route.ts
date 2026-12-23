import { setAdAssetCover } from "@citeladder/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { problem, readJson } from "@/lib/api";
import { actorOf, draftRequest, serveDraftAsset } from "@/lib/ad-draft-api";
import { coverSchema } from "@/lib/ad-drafts";
import { storeCover } from "@/lib/assets";

type Context = RouteContext<"/api/c/[client]/ad-drafts/[id]/assets/[asset]/cover">;

export async function GET(_request: Request, context: Context) {
  return serveDraftAsset(await context.params, "cover");
}

export async function POST(request: Request, context: Context) {
  const params = await context.params;
  const scoped = await draftRequest(params);
  if (scoped.kind === "denied") return scoped.response;
  const { client, db, draft } = scoped.scope;
  const assetId = z.uuid().safeParse(params.asset);
  const video = draft.assets.find((asset) => asset.id === assetId.data && asset.kind === "video");
  if (video === undefined) return problem("not_found");
  const body = await readJson(request, coverSchema);
  if (body.kind === "denied") return body.response;
  const coverRef = await storeCover({ clientId: client.id, assetId: video.id, cover: body.data });
  const scope = { clientId: client.id, draftId: draft.id, assetId: video.id };
  const outcome = await setAdAssetCover(db, { ...scope, coverRef, actor: actorOf(scoped.scope) });
  return outcome === "saved" ? NextResponse.json({ outcome }) : problem("conflict");
}
