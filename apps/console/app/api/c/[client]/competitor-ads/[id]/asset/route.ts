import { competitorAdAssetRef } from "@citeladder/db";
import { z } from "zod";
import { problem } from "@/lib/api";
import { assetStore, PRIVATE_ASSET_HEADERS } from "@/lib/assets";
import { clientRequest } from "@/lib/insight-api";

export async function GET(_request: Request, context: RouteContext<"/api/c/[client]/competitor-ads/[id]/asset">) {
  const params = await context.params;
  const scoped = await clientRequest(params.client);
  if (scoped.kind === "denied") return scoped.response;
  const adId = z.uuid().safeParse(params.id);
  if (!adId.success) return problem("not_found");
  const { db, client } = scoped.scope;
  const ref = await competitorAdAssetRef(db, { clientId: client.id, adId: adId.data });
  if (ref === null) return problem("not_found");
  const asset = await assetStore().get(ref);
  if (asset === null) return problem("not_found");
  return new Response(Buffer.from(asset.body), {
    headers: { ...PRIVATE_ASSET_HEADERS, "content-type": asset.contentType },
  });
}
