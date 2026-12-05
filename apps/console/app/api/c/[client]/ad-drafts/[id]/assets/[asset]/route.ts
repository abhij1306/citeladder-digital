import { adAssetRef, decideAdAsset } from "@citeladder/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { problem, readJson } from "@/lib/api";
import { actorOf, draftRequest } from "@/lib/ad-draft-api";
import { assetDecisionSchema } from "@/lib/ad-drafts";
import { assetStore, PRIVATE_ASSET_HEADERS } from "@/lib/assets";
import { clientRequest } from "@/lib/insight-api";

type Context = RouteContext<"/api/c/[client]/ad-drafts/[id]/assets/[asset]">;

export async function GET(_request: Request, context: Context) {
  const params = await context.params;
  const scoped = await clientRequest(params.client);
  if (scoped.kind === "denied") return scoped.response;
  const assetId = z.uuid().safeParse(params.asset);
  const draftId = z.uuid().safeParse(params.id);
  if (!assetId.success || !draftId.success) return problem("not_found");
  const ref = await adAssetRef(scoped.scope.db, {
    clientId: scoped.scope.client.id,
    draftId: draftId.data,
    assetId: assetId.data,
  });
  const asset = ref === null ? null : await assetStore().get(ref);
  if (asset === null) return problem("not_found");
  return new Response(Buffer.from(asset.body), {
    headers: { ...PRIVATE_ASSET_HEADERS, "content-type": asset.contentType },
  });
}

export async function POST(request: Request, context: Context) {
  const params = await context.params;
  const scoped = await draftRequest(params);
  if (scoped.kind === "denied") return scoped.response;
  const body = await readJson(request, assetDecisionSchema);
  if (body.kind === "denied") return body.response;
  const assetId = z.uuid().safeParse(params.asset);
  if (!assetId.success || !scoped.scope.draft.assets.some((asset) => asset.id === assetId.data)) {
    return problem("not_found");
  }
  const outcome = await decideAdAsset(scoped.scope.db, {
    clientId: scoped.scope.client.id,
    assetId: assetId.data,
    actor: actorOf(scoped.scope),
    decision: body.data.decision,
  });
  return outcome === "decided" ? NextResponse.json({ outcome }) : problem("conflict");
}
