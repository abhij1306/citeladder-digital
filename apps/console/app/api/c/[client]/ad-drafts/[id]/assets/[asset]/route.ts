import { decideAdAsset } from "@citeladder/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { problem, readJson } from "@/lib/api";
import { actorOf, draftRequest, serveDraftAsset } from "@/lib/ad-draft-api";
import { assetDecisionSchema } from "@/lib/ad-drafts";

type Context = RouteContext<"/api/c/[client]/ad-drafts/[id]/assets/[asset]">;

export async function GET(_request: Request, context: Context) {
  return serveDraftAsset(await context.params, "file");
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
