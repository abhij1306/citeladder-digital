import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { localAssetStore } from "@citeladder/adapters/asset-store";
import { createAdWriter, createFakeRuntime, fakeAdWriterScript } from "@citeladder/agent-runtime";
import { engineHttp, memoryLedger } from "@citeladder/adapters/kit";
import { NO_WAIT } from "@citeladder/adapters/kit/testing";
import type { MetaAdsConfig } from "@citeladder/adapters/meta-ads";
import { AD_SETS_JOB, createLogger, type ConnectedGenerator } from "@citeladder/core";
import {
  adDraftById,
  createAdDraft,
  generationUsage,
  insertAdAssets,
  schema,
  setCopyWriting,
  setMediaGenerator,
  startVisual,
  upsertCompetitors,
  type Actor,
} from "@citeladder/db";
import { and, eq } from "drizzle-orm";
import { testDatabaseUrl } from "@citeladder/db/testing";
import { createApp } from "@citeladder/mocks-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDemoClient, TEST_NOW, type DemoClient } from "../test-support.ts";
import type { AdJobDeps } from "./jobs.ts";
import { auditWriterRun, runAdJob } from "./worker.ts";

const adminUrl = testDatabaseUrl();
const SEALED = new Map([
  ["MEDIA_GENERATOR_API_KEY", "key-1"],
  ["MEDIA_GENERATOR_TOKEN", "token-1"],
]);
const actor: Actor = { id: "7c1e2d3f-9b1f-4c55-8f3e-2a8d4f1c7e90", email: "marketer@example.com" };
const caps = { monthly_count_cap: 3, monthly_paise_cap: 100_000, cost_per_generation_paise: 5_000 };
const API: ConnectedGenerator = {
  kind: "api",
  endpoint: "https://mocks.test/media",
  model: "mock-image-1",
  secret_ref: "MEDIA_GENERATOR_API_KEY",
  ...caps,
};
const MCP: ConnectedGenerator = {
  kind: "mcp",
  endpoint: "https://mocks.test/media/mcp",
  tool: "generate_image",
  model: "mock-mcp-image",
  secret_ref: "MEDIA_GENERATOR_TOKEN",
  ...caps,
  monthly_count_cap: 10,
};
const RUNWAY: ConnectedGenerator = {
  kind: "runway",
  endpoint: "https://mocks.test/media/runway",
  model: "gen4.5",
  seconds: 5,
  secret_ref: "MEDIA_GENERATOR_API_KEY",
  ...caps,
  monthly_count_cap: 10,
};

function metaConfig(app: ReturnType<typeof createApp>): MetaAdsConfig {
  return {
    http: engineHttp(
      {
        engine: "meta_ads",
        baseUrl: "http://mocks.test/meta/v27.0",
        headers: { authorization: "Bearer test-token" },
      },
      {
        fetch: (url, init) => Promise.resolve(app.request(url, init)),
        logger: createLogger("test", () => undefined),
        retry: NO_WAIT,
      },
    ),
    adAccountId: "100000000001",
    pageId: null,
    ledger: memoryLedger(),
  };
}

describe.skipIf(adminUrl === undefined)("ad draft jobs", () => {
  let demo: DemoClient;
  let root: string;
  let deps: AdJobDeps;
  let draftId: string;
  const app = createApp();

  beforeAll(async () => {
    demo = await createDemoClient(adminUrl ?? "");
    root = await mkdtemp(join(tmpdir(), "cl-ad-assets-"));
    await demo.database.db
      .insert(schema.users)
      .values({ id: actor.id, email: actor.email, name: "Marketer", role: "marketer" });
    await upsertCompetitors(demo.database.db, {
      clientId: demo.clientId,
      rows: [{ name: "Rival Linen Co", fbPageId: null, igHandle: null, website: null, source: "manual" }],
    });
    draftId = await createAdDraft(demo.database.db, {
      clientId: demo.clientId,
      actor,
      draft: {
        brief: { text: "Cotton quilts that stay cool on hot nights.", product_id: null },
        briefActionId: null,
        campaignRef: "meta:120000001001",
        adSetRef: "meta:120000002001",
        placement: "automatic",
      },
    });
    deps = {
      db: demo.database.db,
      writer: createAdWriter(
        createFakeRuntime({
          secret: "test-only-run-token-secret-0123456789abcdef",
          scripts: () => undefined,
          writerScripts: fakeAdWriterScript,
        }),
        { onRun: auditWriterRun(demo.database.db, createLogger("test")) },
      ),
      store: localAssetStore(root),
      meta: (clientId) =>
        clientId === demo.clientId ? { kind: "ok", value: metaConfig(app) } : { kind: "not_configured" },
      secret: async (name) => SEALED.get(name) ?? null,
      fetch: async (input, init) => app.fetch(new Request(input, init)),
      sleep: () => Promise.resolve(),
      logger: createLogger("test"),
      now: () => TEST_NOW,
    };
  });

  afterAll(async () => {
    await demo.database.close();
    await rm(root, { recursive: true, force: true });
  });

  const scope = () => ({ clientId: demo.clientId, draftId });
  const generate = async (note: string | null = null, startAssetId: string | null = null) => {
    const requestId = await startVisual(deps.db, scope());
    return runAdJob(deps, {
      name: "ad_generate",
      data: { ...scope(), userId: actor.id, requestId, note, startAssetId },
    });
  };

  it("writes 3 copy variants of each field with the fake writer", async () => {
    await setCopyWriting(deps.db, scope());
    expect(await runAdJob(deps, { name: "ad_copy", data: scope() })).toEqual({ kind: "written" });
    const draft = await adDraftById(deps.db, scope());
    expect(draft?.copyState).toBe("ready");
    expect(draft?.copy?.primary_text).toHaveLength(3);
    expect(draft?.copy?.primary_text[0]?.text).toBe("Cotton quilts that stay cool on hot nights.");
    const audited = await deps.db
      .select({ actor: schema.auditLog.actor, payload: schema.auditLog.payload })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.verb, "agent.ad_copy"), eq(schema.auditLog.target, `client:${demo.clientId}`)));
    expect(audited).toEqual([
      {
        actor: "agent",
        payload: expect.objectContaining({ status: "ok", transcript_ref: expect.stringMatching(/^fake:/) }),
      },
    ]);
  });

  it("does nothing while the generator is off", async () => {
    expect(await generate()).toEqual({ kind: "off" });
  });

  it("generates AI-marked candidates with the api generator and stops at the monthly cap", async () => {
    await setMediaGenerator(deps.db, API);
    expect(await generate(null, randomUUID())).toMatchObject({
      kind: "failed",
      reason: expect.stringContaining("can't start from a picture"),
    });
    expect(await generate()).toEqual({ kind: "generated", assets: 2 });
    expect(await generate()).toEqual({ kind: "generated", assets: 1 });
    expect(await generate()).toEqual({ kind: "capped", reason: "This client reached its monthly generation cap." });
    expect(await generationUsage(deps.db, { clientId: demo.clientId, at: TEST_NOW })).toEqual({
      count: 3,
      paise: 15_000,
    });
    const draft = await adDraftById(deps.db, scope());
    expect(draft?.assets.map((asset) => [asset.origin, asset.model, asset.accepted])).toEqual([
      ["generated", "mock-image-1", false],
      ["generated", "mock-image-1", false],
      ["generated", "mock-image-1", false],
    ]);
    const stored = await deps.store.get(draft?.assets[0]?.storageRef ?? "");
    expect(stored?.contentType).toBe("image/png");
  });

  it("generates with the mcp generator and refuses prompts that name a competitor", async () => {
    await setMediaGenerator(deps.db, MCP);
    expect(await generate("Like the Rival Linen Co ads")).toEqual({
      kind: "refused",
      reason: "The prompt names a competitor (Rival Linen Co).",
    });
    expect(await generate()).toEqual({ kind: "generated", assets: 2 });
    const draft = await adDraftById(deps.db, scope());
    expect(draft?.assets.filter((asset) => asset.model === "mock-mcp-image")).toHaveLength(2);
  });

  it("fails without counting when the credential is missing", async () => {
    const before = await generationUsage(deps.db, { clientId: demo.clientId, at: TEST_NOW });
    const requestId = await startVisual(deps.db, scope());
    expect(
      await runAdJob(
        { ...deps, secret: async () => null },
        { name: "ad_generate", data: { ...scope(), userId: actor.id, requestId, note: null, startAssetId: null } },
      ),
    ).toEqual({
      kind: "failed",
      reason: "The generator credential MEDIA_GENERATOR_TOKEN is not stored.",
    });
    expect(await generationUsage(deps.db, { clientId: demo.clientId, at: TEST_NOW })).toEqual(before);
    await setMediaGenerator(deps.db, { kind: "none" });
  });

  it("makes a Runway video, from words or the marketer's own picture, and keeps the reason when it fails", async () => {
    await setMediaGenerator(deps.db, RUNWAY);
    expect(await startVisual(deps.db, scope())).not.toBeNull();
    expect(await startVisual(deps.db, scope())).toBeNull();
    expect((await adDraftById(deps.db, scope()))?.visual).toEqual({ kind: "making" });
    await deps.db.update(schema.adDrafts).set({ visualRequestId: null, visualRequestedAt: null });

    expect(await generate()).toEqual({ kind: "generated", assets: 1 });
    const pictureId = randomUUID();
    const storageRef = `ad-assets/${demo.clientId}/${pictureId}.png`;
    await deps.store.put(storageRef, { body: new Uint8Array([1, 2, 3]), contentType: "image/png" });
    const picture = {
      origin: "upload",
      id: pictureId,
      kind: "image",
      storageRef,
      fileName: null,
      coverRef: null,
    } as const;
    expect(await insertAdAssets(deps.db, { ...scope(), actor, assets: [picture] })).toBe("saved");
    expect(await generate(null, pictureId)).toEqual({ kind: "generated", assets: 1 });
    const draft = await adDraftById(deps.db, scope());
    const videos = draft?.assets.filter((asset) => asset.model === "gen4.5") ?? [];
    expect(videos.map((asset) => [asset.kind, asset.accepted])).toEqual([
      ["video", false],
      ["video", false],
    ]);
    expect(draft?.visual).toEqual({ kind: "idle" });

    expect(await generate(null, randomUUID())).toMatchObject({ kind: "failed" });
    expect(await generate("unsafe scene")).toMatchObject({ kind: "failed" });
    expect((await adDraftById(deps.db, scope()))?.visual).toEqual({
      kind: "failed",
      reason: expect.stringContaining("Runway still charged 60 credits."),
    });
  });

  it("runs a request queued before an upgrade, which has no id of its own", async () => {
    const data = { ...scope(), userId: actor.id, note: null };
    expect(await runAdJob(deps, { name: "ad_generate", data })).toEqual({ kind: "generated", assets: 1 });
    expect((await adDraftById(deps.db, scope()))?.visual).toEqual({ kind: "idle" });
  });

  it("does not spend on a request that a newer one replaced", async () => {
    const before = await generationUsage(deps.db, { clientId: demo.clientId, at: TEST_NOW });
    const data = { ...scope(), userId: actor.id, requestId: randomUUID(), note: null, startAssetId: null };
    expect(await runAdJob(deps, { name: "ad_generate", data })).toMatchObject({ kind: "failed" });
    expect(await generationUsage(deps.db, { clientId: demo.clientId, at: TEST_NOW })).toEqual(before);
    await setMediaGenerator(deps.db, { kind: "none" });
  });

  it("asks Meta about each ad set in a sheet without writing anything", async () => {
    await app.request("/_admin/scenario/default", { method: "POST" });
    const check = (clientId: string) =>
      runAdJob(deps, {
        name: AD_SETS_JOB,
        data: {
          clientId,
          ad_sets: [
            { campaign: "meta:120000000001", ad_set: "meta:120000000101", ads: 2 },
            { campaign: "meta:120000000001", ad_set: "meta:120000000101", ads: 50 },
            { campaign: "meta:120000000002", ad_set: "meta:120000000101", ads: 1 },
            { campaign: "meta:120000000001", ad_set: "meta:120000999999", ads: 1 },
          ],
        },
      });
    const result = await check(demo.clientId);
    const answers = result.kind === "checked" ? result.ad_sets : [];
    expect(answers[0]).toMatchObject({ name: expect.any(String), problem: null });
    expect(answers.slice(1).map((answer) => answer.problem)).toEqual([
      expect.stringContaining("over Meta's limit of 50"),
      "ad set 120000000101 belongs to campaign 120000000001, expected 120000000002",
      "ad set 120000999999 does not exist in Meta",
    ]);
    expect(await (await app.request("/_admin/log?prefix=/meta")).json()).toMatchObject({ writes: [] });
    expect(await check("another_client")).toMatchObject({ kind: "unavailable" });
  });
});
