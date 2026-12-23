import { randomUUID } from "node:crypto";
import { adCoverKey, assetStoreFromEnv, type AssetStore } from "@citeladder/adapters/asset-store";
import type { z } from "zod";
import type { coverSchema } from "./ad-drafts";

const holder = globalThis as typeof globalThis & { citeladderAssets?: AssetStore };

export function assetStore(): AssetStore {
  holder.citeladderAssets ??= assetStoreFromEnv(process.env, fetch);
  return holder.citeladderAssets;
}

export async function storeCover(input: {
  readonly clientId: string;
  readonly assetId: string;
  readonly cover: z.output<typeof coverSchema>;
}): Promise<string> {
  const contentType = input.cover.content_type;
  const key = adCoverKey({ clientId: input.clientId, assetId: input.assetId, coverId: randomUUID(), contentType });
  await assetStore().put(key, { body: new Uint8Array(Buffer.from(input.cover.data, "base64")), contentType });
  return key;
}

export async function assetResponse(ref: string | null): Promise<Response | null> {
  const asset = ref === null ? null : await assetStore().get(ref);
  if (asset === null) return null;
  return new Response(Buffer.from(asset.body), {
    headers: { ...PRIVATE_ASSET_HEADERS, "content-type": asset.contentType },
  });
}

export const PRIVATE_ASSET_HEADERS = {
  "cache-control": "private, no-store",
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; sandbox",
  "content-disposition": "inline",
} as const;
