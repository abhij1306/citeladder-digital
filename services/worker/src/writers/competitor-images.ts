import { competitorAssetKey, type AssetStore } from "@citeladder/adapters/asset-store";
import type { Fetch } from "@citeladder/adapters/kit";
import { ASSET_TYPES, LIMITS } from "@citeladder/core";

export type SaveCompetitorImage = (image: {
  readonly clientId: string;
  readonly adId: string;
  readonly url: string;
}) => Promise<string>;

const IMAGE_HOST = /(?:^|\.)fbcdn\.net$/;
const IMAGE_TIMEOUT_MS = 20_000;

async function boundedBody(response: Response): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > LIMITS.competitorAdAssetBytes) throw new Error("image is over the asset size limit");
    chunks.push(chunk);
  }
  if (size === 0) throw new Error("image is empty");
  return new Uint8Array(Buffer.concat(chunks));
}

export function competitorImageSaver(deps: { readonly store: AssetStore; readonly fetch: Fetch }): SaveCompetitorImage {
  return async ({ clientId, adId, url }) => {
    const target = new URL(url);
    if (target.protocol !== "https:" || !IMAGE_HOST.test(target.hostname)) {
      throw new Error(`image host ${target.hostname} is not Meta's`);
    }
    const response = await deps.fetch(target.toString(), {
      redirect: "error",
      signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`image answered ${response.status}`);
    const answered = response.headers.get("content-type")?.split(";")[0]?.trim();
    const type = ASSET_TYPES.find((candidate) => candidate.contentType === answered);
    if (type === undefined || !type.contentType.startsWith("image/")) {
      throw new Error(`image has type ${answered ?? "unknown"}`);
    }
    const key = competitorAssetKey({ clientId, adId, contentType: type.contentType });
    await deps.store.put(key, { body: await boundedBody(response), contentType: type.contentType });
    return key;
  };
}
