import { randomUUID } from "node:crypto";
import { creatorAssetKey } from "@citeladder/adapters/asset-store";
import { ASSET_TYPES, LIMITS } from "@citeladder/core";
import { deliverableAssetRef, submitDeliverableFile, takesFile } from "@citeladder/db";
import { problem, readForm } from "@/lib/api";
import { assetStore, PRIVATE_ASSET_HEADERS } from "@/lib/assets";
import { creatorRequest, savedResponse } from "@/lib/creator-api";

type Context = RouteContext<"/api/c/[client]/creator-deliverables/[id]/file">;

const FORM_OVERHEAD_BYTES = 65_536;

export async function GET(_request: Request, context: Context) {
  const scoped = await creatorRequest(await context.params);
  if (scoped.kind === "denied") return scoped.response;
  const { db, scope } = scoped.write;
  const ref = await deliverableAssetRef(db, { clientId: scope.clientId, deliverableId: scoped.id });
  const asset = ref === null ? null : await assetStore().get(ref);
  if (asset === null) return problem("not_found");
  return new Response(Buffer.from(asset.body), {
    headers: { ...PRIVATE_ASSET_HEADERS, "content-type": asset.contentType },
  });
}

export async function POST(request: Request, context: Context) {
  const scoped = await creatorRequest(await context.params);
  if (scoped.kind === "denied") return scoped.response;
  const { db, scope } = scoped.write;
  if (!(await takesFile(db, { clientId: scope.clientId, deliverableId: scoped.id }))) return problem("conflict");
  const form = await readForm(request, LIMITS.adAssetBytes + FORM_OVERHEAD_BYTES);
  if (form.kind === "denied") return form.response;
  const file = form.data.get("asset");
  const type = file instanceof File ? ASSET_TYPES.find((known) => known.contentType === file.type) : undefined;
  if (!(file instanceof File) || type === undefined || file.size === 0 || file.size > LIMITS.adAssetBytes) {
    return problem("invalid", ["asset"]);
  }
  const { contentType } = type;
  const assetRef = creatorAssetKey({ clientId: scope.clientId, fileId: randomUUID(), contentType });
  await assetStore().put(assetRef, { body: new Uint8Array(await file.arrayBuffer()), contentType });
  return savedResponse(await submitDeliverableFile(db, { ...scope, deliverableId: scoped.id, assetRef }), {
    missing: "conflict",
  });
}
