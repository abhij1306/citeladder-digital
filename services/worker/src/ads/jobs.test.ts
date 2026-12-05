import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { localAssetStore } from "@citeladder/adapters/asset-store";
import { createAdWriter, createFakeRuntime, fakeAdWriterScript } from "@citeladder/agent-runtime";
import { createLogger, type ConnectedGenerator } from "@citeladder/core";
import {
  adDraftById,
  createAdDraft,
  generationUsage,
  schema,
  setCopyWriting,
  setMediaGenerator,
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
      secret: async (name) => SEALED.get(name) ?? null,
      fetch: async (input, init) => app.fetch(new Request(input, init)),
      logger: createLogger("test"),
      now: () => TEST_NOW,
    };
  });

  afterAll(async () => {
    await demo.database.close();
    await rm(root, { recursive: true, force: true });
  });

  const scope = () => ({ clientId: demo.clientId, draftId });
  const generate = (note: string | null = null) =>
    runAdJob(deps, { name: "ad_generate", data: { ...scope(), userId: actor.id, note } });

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
    expect(
      await runAdJob(
        { ...deps, secret: async () => null },
        { name: "ad_generate", data: { ...scope(), userId: actor.id, note: null } },
      ),
    ).toEqual({
      kind: "failed",
      reason: "The generator credential MEDIA_GENERATOR_TOKEN is not stored.",
    });
    expect(await generationUsage(deps.db, { clientId: demo.clientId, at: TEST_NOW })).toEqual(before);
    await setMediaGenerator(deps.db, { kind: "none" });
  });
});
