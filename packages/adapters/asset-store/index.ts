import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { assetContentType, assetExtension, LIMITS, type AssetContentType } from "@citeladder/core";
import { trimSlashes, type Fetch } from "@citeladder/core/http";
import { z } from "zod";
import { blankToNull, parseBaseUrl } from "../kit/index.ts";
import { amzDate, sha256Hex, signS3, type S3Credentials } from "./s3.ts";

export { signS3 } from "./s3.ts";

export type StoredAsset = { readonly body: Uint8Array; readonly contentType: AssetContentType };

export type AssetStore = {
  readonly kind: "s3" | "local";
  readonly put: (key: string, asset: StoredAsset) => Promise<void>;
  readonly get: (key: string) => Promise<StoredAsset | null>;
  readonly has: (key: string) => Promise<boolean>;
};

export class AssetKeyError extends Error {
  constructor(key: string) {
    super(`not a storable asset key: ${key}`);
    this.name = "AssetKeyError";
  }
}

export class AssetTooLargeError extends Error {
  constructor(bytes: number) {
    super(`asset of ${bytes} bytes is over the ${LIMITS.competitorAdAssetBytes}-byte limit`);
    this.name = "AssetTooLargeError";
  }
}

function assetKey(folder: string, input: { readonly id: string; readonly contentType: AssetContentType }): string {
  const key = `${folder}/${input.id}.${assetExtension(input.contentType) ?? ""}`;
  if (assetContentType(key) !== input.contentType) throw new AssetKeyError(key);
  return key;
}

export function competitorAssetKey(input: {
  readonly clientId: string;
  readonly adId: string;
  readonly contentType: AssetContentType;
}): string {
  return assetKey(`competitor-ads/${input.clientId}`, { id: input.adId, contentType: input.contentType });
}

export function adAssetKey(input: {
  readonly clientId: string;
  readonly assetId: string;
  readonly contentType: AssetContentType;
}): string {
  return assetKey(`ad-assets/${input.clientId}`, { id: input.assetId, contentType: input.contentType });
}

export function creatorAssetKey(input: {
  readonly clientId: string;
  readonly fileId: string;
  readonly contentType: AssetContentType;
}): string {
  return assetKey(`creator-content/${input.clientId}`, { id: input.fileId, contentType: input.contentType });
}

export function adCoverKey(input: {
  readonly clientId: string;
  readonly assetId: string;
  readonly coverId: string;
  readonly contentType: "image/jpeg" | "image/png";
}): string {
  return `ad-assets/${input.clientId}/${input.assetId}-cover-${input.coverId}.${input.contentType === "image/png" ? "png" : "jpg"}`;
}

function checked(key: string, asset?: StoredAsset): AssetContentType {
  const type = assetContentType(key);
  if (type === null || (asset !== undefined && asset.contentType !== type)) throw new AssetKeyError(key);
  if (asset !== undefined && asset.body.byteLength > LIMITS.competitorAdAssetBytes)
    throw new AssetTooLargeError(asset.body.byteLength);
  return type;
}

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

export function localAssetStore(root: string): AssetStore {
  return {
    kind: "local",
    put: async (key, asset) => {
      checked(key, asset);
      const path = join(root, key);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, asset.body);
    },
    get: async (key) => {
      const contentType = checked(key);
      try {
        return { body: new Uint8Array(await readFile(join(root, key))), contentType };
      } catch (error) {
        if (isMissingFile(error)) return null;
        throw error;
      }
    },
    has: async (key) => {
      checked(key);
      try {
        return (await stat(join(root, key))).isFile();
      } catch (error) {
        if (isMissingFile(error)) return false;
        throw error;
      }
    },
  };
}

export type S3StoreConfig = {
  readonly endpoint: string;
  readonly bucket: string;
  readonly region: string;
  readonly prefix: string;
  readonly credentials: S3Credentials;
  readonly fetch: Fetch;
  readonly now?: () => Date;
};

export function s3AssetStore(cfg: S3StoreConfig): AssetStore {
  const send = (method: "GET" | "HEAD" | "PUT", key: string, body?: Uint8Array) => {
    const url = new URL(`${trimSlashes(cfg.endpoint)}/${cfg.bucket}/${cfg.prefix}/${key}`);
    const headers: Record<string, string> = {
      "x-amz-content-sha256": sha256Hex(body ?? ""),
      "x-amz-date": amzDate(cfg.now?.() ?? new Date()),
      ...(body === undefined ? {} : { "content-type": checked(key) }),
    };
    const authorization = signS3({ method, url, headers, region: cfg.region, credentials: cfg.credentials });
    return cfg.fetch(url.toString(), {
      method,
      headers: { ...headers, authorization },
      ...(body === undefined ? {} : { body: Buffer.from(body) }),
    });
  };
  return {
    kind: "s3",
    put: async (key, asset) => {
      checked(key, asset);
      const response = await send("PUT", key, asset.body);
      if (!response.ok) throw new Error(`asset store PUT answered ${response.status}`);
    },
    get: async (key) => {
      const contentType = checked(key);
      const response = await send("GET", key);
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`asset store GET answered ${response.status}`);
      return { body: new Uint8Array(await response.arrayBuffer()), contentType };
    },
    has: async (key) => {
      checked(key);
      const response = await send("HEAD", key);
      if (response.status === 404) return false;
      if (!response.ok) throw new Error(`asset store HEAD answered ${response.status}`);
      return true;
    },
  };
}

const OBJECT_PATH_PATTERN = /^[A-Za-z0-9_-][A-Za-z0-9._-]*(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/;
const objectPath = z.string().regex(OBJECT_PATH_PATTERN);

const s3EnvSchema = z.object({
  BACKUP_S3_ENDPOINT: z.string().min(1),
  BACKUP_S3_BUCKET: objectPath,
  BACKUP_S3_PREFIX: objectPath.default("citeladder"),
  ASSET_S3_SECRET_ACCESS_KEY: z.string().min(1),
});

export const DEFAULT_ASSET_DIR = join(homedir(), ".citeladder", "assets");

export function assetStoreFromEnv(env: NodeJS.ProcessEnv, fetch: Fetch): AssetStore {
  const bucket = blankToNull(env["BACKUP_S3_BUCKET"]);
  const keyId = blankToNull(env["ASSET_S3_ACCESS_KEY_ID"]);
  if (bucket === null || keyId === null)
    return localAssetStore(blankToNull(env["ASSET_LOCAL_DIR"]) ?? DEFAULT_ASSET_DIR);
  const parsed = s3EnvSchema.safeParse({ ...env, BACKUP_S3_PREFIX: blankToNull(env["BACKUP_S3_PREFIX"]) ?? undefined });
  if (!parsed.success) {
    const names = [...new Set(parsed.error.issues.map((issue) => issue.path.join(".")))];
    throw new Error(`${names.join(", ")} missing or not valid`);
  }
  const s3 = parsed.data;
  return s3AssetStore({
    endpoint: parseBaseUrl("BACKUP_S3_ENDPOINT", s3.BACKUP_S3_ENDPOINT),
    bucket: s3.BACKUP_S3_BUCKET,
    region: blankToNull(env["BACKUP_S3_REGION"]) ?? "us-east-1",
    prefix: `${s3.BACKUP_S3_PREFIX}-assets`,
    credentials: { accessKeyId: keyId, secretAccessKey: s3.ASSET_S3_SECRET_ACCESS_KEY },
    fetch,
  });
}
