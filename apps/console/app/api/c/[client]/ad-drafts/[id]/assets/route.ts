import { randomUUID } from "node:crypto";
import { adAssetKey } from "@citeladder/adapters/asset-store";
import { insertAdAssets } from "@citeladder/db";
import { NextResponse } from "next/server";
import { readJson } from "@/lib/api";
import { actorOf, draftRequest } from "@/lib/ad-draft-api";
import { assetKind, uploadSchema } from "@/lib/ad-drafts";
import { assetStore } from "@/lib/assets";

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/ad-drafts/[id]/assets">) {
  const scoped = await draftRequest(await context.params);
  if (scoped.kind === "denied") return scoped.response;
  const body = await readJson(request, uploadSchema);
  if (body.kind === "denied") return body.response;
  const { db, client, draft } = scoped.scope;
  const id = randomUUID();
  const contentType = body.data.content_type;
  const storageRef = adAssetKey({ clientId: client.id, assetId: id, contentType });
  await assetStore().put(storageRef, { body: new Uint8Array(Buffer.from(body.data.data, "base64")), contentType });
  await insertAdAssets(db, {
    clientId: client.id,
    draftId: draft.id,
    actor: actorOf(scoped.scope),
    assets: [{ origin: "upload", id, kind: assetKind(contentType), storageRef }],
  });
  return NextResponse.json({ id }, { status: 201 });
}
