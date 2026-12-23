import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  AssetKeyError,
  assetStoreFromEnv,
  AssetTooLargeError,
  competitorAssetKey,
  localAssetStore,
  s3AssetStore,
  signS3,
} from "./index.ts";

const PNG = { body: new Uint8Array([0x89, 0x50, 0x4e, 0x47]), contentType: "image/png" as const };
const AD = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const EXAMPLE_SECRET = ["wJalrXUtnFEMI", "K7MDENG", "bPxRfiCYEXAMPLEKEY"].join("/");
const EXAMPLE_KEY_ID = ["AKIAIOSFODNN7", "EXAMPLE"].join("");

describe("S3 request signing", () => {
  it("matches the AWS Signature Version 4 example for GET Object", () => {
    const authorization = signS3({
      method: "GET",
      url: new URL("https://examplebucket.s3.amazonaws.com/test.txt"),
      headers: {
        range: "bytes=0-9",
        "x-amz-content-sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
        "x-amz-date": "20130524T000000Z",
      },
      region: "us-east-1",
      credentials: { accessKeyId: EXAMPLE_KEY_ID, secretAccessKey: EXAMPLE_SECRET },
    });
    expect(authorization).toBe(
      `AWS4-HMAC-SHA256 Credential=${EXAMPLE_KEY_ID}/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41`,
    );
  });
});

describe("asset keys", () => {
  it("names a competitor asset by client and ad, and refuses anything that could leave the store", async () => {
    expect(competitorAssetKey({ clientId: "demo_home_textiles", adId: AD, contentType: "image/png" })).toBe(
      `competitor-ads/demo_home_textiles/${AD}.png`,
    );
    const store = localAssetStore(join(tmpdir(), "unused-asset-root"));
    await expect(store.get("../etc/passwd.png")).rejects.toThrow(AssetKeyError);
    await expect(store.get("competitor-ads/a/../../b.png")).rejects.toThrow(AssetKeyError);
    await expect(store.put("competitor-ads/a/b.jpg", PNG)).rejects.toThrow(AssetKeyError);
    await expect(store.get("competitor-ads/a/b.svg")).rejects.toThrow(AssetKeyError);
  });
});

describe("local asset store", () => {
  const roots: string[] = [];
  afterAll(() => Promise.all(roots.map((root) => rm(root, { recursive: true, force: true }))));

  it("round-trips an asset and answers null for a missing one", async () => {
    const root = await mkdtemp(join(tmpdir(), "cl-assets-"));
    roots.push(root);
    const store = assetStoreFromEnv(
      { ASSET_LOCAL_DIR: root, BACKUP_S3_BUCKET: "backups", ASSET_S3_ACCESS_KEY_ID: "" },
      fetch,
    );
    expect(store.kind).toBe("local");
    const key = `competitor-ads/demo/${AD}.png`;
    await store.put(key, PNG);
    expect(await readFile(join(root, key))).toEqual(Buffer.from(PNG.body));
    expect(await store.get(key)).toEqual(PNG);
    expect(await store.get("competitor-ads/demo/missing.png")).toBeNull();
  });

  it("refuses an asset over the size limit", async () => {
    const store = localAssetStore(join(tmpdir(), "unused-asset-root"));
    const huge = { body: new Uint8Array(26_214_401), contentType: "image/png" as const };
    await expect(store.put(`competitor-ads/demo/${AD}.png`, huge)).rejects.toThrow(AssetTooLargeError);
  });
});

describe("S3 asset store (backup bucket)", () => {
  it("writes and reads under the bucket's asset prefix, outside the backup sets, with signed requests", async () => {
    const objects = new Map<string, Uint8Array>();
    const calls: { method: string; url: string; headers: Headers }[] = [];
    const store = assetStoreFromEnv(
      {
        BACKUP_S3_ENDPOINT: "http://s3.test:9000/",
        BACKUP_S3_BUCKET: "backups",
        ASSET_S3_ACCESS_KEY_ID: "key-id",
        ASSET_S3_SECRET_ACCESS_KEY: "test-only-secret",
        BACKUP_S3_PREFIX: "nightly",
      },
      async (url, init) => {
        const headers = new Headers(init?.headers);
        calls.push({ method: init?.method ?? "GET", url, headers });
        if (init?.method === "PUT") {
          objects.set(url, new Uint8Array(await new Response(init.body).arrayBuffer()));
          return new Response(null, { status: 200 });
        }
        const body = objects.get(url);
        return body === undefined ? new Response("NoSuchKey", { status: 404 }) : new Response(Buffer.from(body));
      },
    );
    expect(store.kind).toBe("s3");
    const key = `competitor-ads/demo/${AD}.png`;
    await store.put(key, PNG);
    expect(await store.get(key)).toEqual(PNG);
    expect(await store.get("competitor-ads/demo/missing.png")).toBeNull();
    expect(await store.has(key)).toBe(true);
    expect(await store.has("competitor-ads/demo/missing.png")).toBe(false);
    expect(calls.map((call) => call.method)).toEqual(["PUT", "GET", "GET", "HEAD", "HEAD"]);
    expect(calls[0]?.url).toBe(`http://s3.test:9000/backups/nightly-assets/${key}`);
    expect(calls[0]?.headers.get("content-type")).toBe("image/png");
    expect(calls[0]?.headers.get("authorization")).toMatch(
      /^AWS4-HMAC-SHA256 Credential=key-id\/\d{8}\/us-east-1\/s3\/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
    );
  });

  it("refuses a bucket prefix that is not a plain object path", () => {
    const env = {
      BACKUP_S3_ENDPOINT: "http://s3.test",
      BACKUP_S3_BUCKET: "backups",
      ASSET_S3_ACCESS_KEY_ID: "key-id",
      ASSET_S3_SECRET_ACCESS_KEY: "test-only-secret",
    };
    expect(() => assetStoreFromEnv({ ...env, BACKUP_S3_PREFIX: "../nightly" }, fetch)).toThrow();
    expect(() => assetStoreFromEnv({ ...env, BACKUP_S3_PREFIX: "nightly?x=1" }, fetch)).toThrow();
  });

  it("surfaces a store error instead of serving nothing", async () => {
    const store = s3AssetStore({
      endpoint: "http://s3.test",
      bucket: "b",
      region: "us-east-1",
      prefix: "p",
      credentials: { accessKeyId: "k", secretAccessKey: "s" },
      fetch: () => Promise.resolve(new Response("denied", { status: 403 })),
    });
    await expect(store.get(`competitor-ads/demo/${AD}.png`)).rejects.toThrow("asset store GET answered 403");
  });
});
