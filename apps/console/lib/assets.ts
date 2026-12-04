import { assetStoreFromEnv, type AssetStore } from "@citeladder/adapters/asset-store";

const holder = globalThis as typeof globalThis & { citeladderAssets?: AssetStore };

export function assetStore(): AssetStore {
  holder.citeladderAssets ??= assetStoreFromEnv(process.env, fetch);
  return holder.citeladderAssets;
}

export const PRIVATE_ASSET_HEADERS = {
  "cache-control": "private, no-store",
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; sandbox",
  "content-disposition": "inline",
} as const;
