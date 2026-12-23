import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { adAssetKey, adCoverKey, localAssetStore } from "@citeladder/adapters/asset-store";
import { engineHttp, memoryLedger } from "@citeladder/adapters/kit";
import { NO_WAIT } from "@citeladder/adapters/kit/testing";
import { createLogger, LIMITS, type CopyVariants } from "@citeladder/core";
import {
  addAdItems,
  adDraftById,
  createAdDraft,
  decideAction,
  insertAdAssets,
  saveCopy,
  schema,
  submitAdDraft,
  type NewAdAsset,
} from "@citeladder/db";
import { testDatabaseUrl } from "@citeladder/db/testing";
import { createApp } from "@citeladder/mocks-server";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { runJob } from "../jobs.ts";
import { createDemoClient, demoDeps, inlineDeps, seedOnce, type DemoClient } from "../test-support.ts";
import { configured } from "../configured.ts";
import { LAUNCH_WAITING_NOTE } from "./execute.ts";
import { addNote, holdingAction } from "./store.ts";
import { NO_TARGETS, type ExecutionTargets } from "./targets.ts";

const adminUrl = testDatabaseUrl();
const META = "http://mocks.test/meta/v27.0";
const CAMPAIGN = "meta:120000001001";
const AD_SET = "meta:120000002001";
const actor = { id: "6b0d6c1e-9b1f-4c55-8f3e-2a8d4f1c7e91", email: "marketer@example.com" };
const PNG = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
const variant = (text: string) => ({ text, note: null });
const COPY: CopyVariants = {
  primary_text: [variant("Soft cotton for hot nights"), variant("Cooler sleep, all summer"), variant("Washed linen")],
  headline: [variant("Sleep cooler"), variant("Soft cotton sets"), variant("King size, cool")],
  description: [variant("Free delivery"), variant("Easy returns"), variant("Pre-washed")],
};

const writeLogSchema = z.object({
  writes: z.array(z.object({ method: z.string(), path: z.string(), body: z.unknown() })),
});

describe.skipIf(adminUrl === undefined)("Launching an approved ad draft on Meta", () => {
  let demo: DemoClient;
  let assetDir: string;
  let clock = new Date("2026-11-05T06:30:00Z");
  let failActivation: number | null = null;
  let activations = 0;
  const mocks = createApp();
  const activation = JSON.stringify({ status: "ACTIVE" });

  const targets = (): ExecutionTargets => ({
    ...NO_TARGETS,
    adAssets: configured(() => localAssetStore(assetDir)),
    meta: configured(() => ({
      http: engineHttp(
        { engine: "meta_ads", baseUrl: META, headers: { authorization: "Bearer test-token" } },
        {
          fetch: (url, init) => {
            if (init?.body === activation) activations += 1;
            if (init?.body === activation && activations === failActivation) {
              return Promise.resolve(Response.json({ error: { message: "Ad rejected", code: 100 } }, { status: 400 }));
            }
            return Promise.resolve(mocks.request(url, init));
          },
          logger: createLogger("worker-test", () => undefined),
          retry: NO_WAIT,
        },
      ),
      adAccountId: "100000000001",
      pageId: "400000000001",
      ledger: memoryLedger(),
    })),
  });
  const deps = () => inlineDeps({ ...demoDeps(demo), executionTargets: targets, now: () => clock });
  const sweep = () =>
    runJob(deps(), { name: "actions_sweep", id: "sweep", payload: { clientId: demo.clientId }, retried: false });
  const metaWrites = async () =>
    writeLogSchema.parse(await (await mocks.request("/_admin/log?prefix=/meta")).json()).writes;

  async function briefAction(): Promise<string> {
    const [row] = await demo.database.db
      .insert(schema.actions)
      .values({
        clientId: demo.clientId,
        checkKey: "competitor_ads",
        title: "Brief a social-proof creative",
        priority: "medium",
        estImpactPaiseMonth: null,
        impactKind: "conversion",
        confidence: "medium",
        finding: "Three competitors run social-proof ads for 30 days or more.",
        evidence: [{ source: "sql", query: "select 1", rows: 1, snapshot: [] }],
        reasoning: ["No live creative of ours leads with social proof."],
        proposal: { type: "creative_brief", executor: "none", brief: "Lead with reviews." },
        measurement: { window_days: 14, metric: "ctr", query_id: "channel_ctr", params: {} },
        fingerprint: `competitor_ads:creative_brief:${clock.getTime()}`,
      })
      .returning({ id: schema.actions.id });
    if (row === undefined) throw new Error("no brief row");
    return row.id;
  }

  async function storedVisual(video: string | null): Promise<NewAdAsset> {
    const store = localAssetStore(assetDir);
    const id = crypto.randomUUID();
    const contentType = video === null ? ("image/png" as const) : ("video/mp4" as const);
    const storageRef = adAssetKey({ clientId: demo.clientId, assetId: id, contentType });
    const body = video === null ? PNG : new TextEncoder().encode(video);
    await store.put(storageRef, { body, contentType });
    if (video === null) return { origin: "upload", id, kind: "image", storageRef, fileName: null, coverRef: null };
    const cover = { clientId: demo.clientId, assetId: id, coverId: "a", contentType: "image/png" } as const;
    const coverRef = adCoverKey(cover);
    await store.put(coverRef, { body: PNG, contentType: "image/png" });
    return { origin: "upload", id, kind: "video", storageRef, fileName: "reel.mp4", coverRef };
  }

  async function draftWithAds(count: number, video: string | null = null) {
    const { db } = demo.database;
    const draftId = await createAdDraft(db, {
      clientId: demo.clientId,
      actor,
      draft: {
        brief: { text: "Cotton quilts for hot nights", product_id: null },
        briefActionId: await briefAction(),
        campaignRef: CAMPAIGN,
        adSetRef: AD_SET,
        placement: "automatic",
      },
    });
    const visual = await storedVisual(video);
    const assetId = visual.id;
    const scope = { clientId: demo.clientId, draftId };
    await insertAdAssets(db, { ...scope, actor, assets: [visual] });
    await saveCopy(db, { ...scope, copy: COPY });
    const itemIds = Array.from({ length: count }, () => crypto.randomUUID());
    for (const [index, id] of itemIds.entries()) {
      const outcome = await addAdItems(db, {
        ...scope,
        actor,
        items: [
          {
            id,
            assetId,
            campaignRef: CAMPAIGN,
            adSetRef: AD_SET,
            adSetName: null,
            primaryText: COPY.primary_text[index % 3]?.text ?? "",
            headline: COPY.headline[index % 3]?.text ?? "",
            description: COPY.description[index % 3]?.text ?? "",
            url: `https://shop.example/cotton?utm_content=ad-${id}`,
            utm: `utm_content=ad-${id}`,
            score: { kind: "not_enough_history", ads: 7 },
            critique: null,
          },
        ],
        replace: false,
      });
      expect(outcome).toBe("added");
    }
    return { draftId, itemIds };
  }

  async function submitAndApprove(draftId: string) {
    const submitted = await submitAdDraft(demo.database.db, { clientId: demo.clientId, draftId, actor });
    if (submitted.kind !== "submitted") throw new Error(`draft not submitted: ${submitted.kind}`);
    const ref = { clientId: demo.clientId, actionId: submitted.actionId };
    expect(await decideAction(demo.database.db, { ref, actor, decision: { kind: "approve" } }, clock)).toBe("recorded");
    return submitted.actionId;
  }

  async function state(actionId: string) {
    const [row] = await demo.database.db
      .select({ status: schema.actions.status })
      .from(schema.actions)
      .where(eq(schema.actions.id, actionId));
    const events = await demo.database.db
      .select({ type: schema.actionEvents.type, payload: schema.actionEvents.payload })
      .from(schema.actionEvents)
      .where(eq(schema.actionEvents.actionId, actionId))
      .orderBy(schema.actionEvents.at);
    return { status: row?.status, events };
  }

  beforeAll(async () => {
    demo = await createDemoClient(adminUrl ?? "");
    assetDir = await mkdtemp(join(tmpdir(), "launch-ads-"));
    await demo.database.db.insert(schema.users).values({ ...actor, name: "Marketer", role: "marketer" });
    await mocks.request("/_admin/scenario/demo", { method: "POST" });
    await seedOnce(demo, ["ingest_shopify", "ingest_ads"]);
  }, 300_000);

  afterAll(async () => {
    await demo.database.close();
    await rm(assetDir, { recursive: true, force: true });
  });

  it("brief → draft with an uploaded image and 3 copy variants → approve → paused, then active → measured", async () => {
    clock = new Date("2026-11-05T06:30:00Z");
    const { draftId, itemIds } = await draftWithAds(3);
    const actionId = await submitAndApprove(draftId);
    expect((await adDraftById(demo.database.db, { clientId: demo.clientId, draftId }))?.status).toBe("in_review");

    await sweep();
    expect((await state(actionId)).status).toBe("measuring");
    const writes = await metaWrites();
    const kinds = writes.map((write) => {
      if (write.path.endsWith("/adimages")) return "image";
      if (write.path.endsWith("/adcreatives")) return "creative";
      if (write.path.endsWith("/ads")) return `ad ${z.object({ status: z.string() }).parse(write.body).status}`;
      return `update ${z.object({ status: z.string() }).parse(write.body).status}`;
    });
    expect(kinds).toEqual([
      "image",
      ...itemIds.flatMap(() => ["creative", "ad PAUSED"]),
      ...itemIds.map(() => "update ACTIVE"),
    ]);
    const draft = await adDraftById(demo.database.db, { clientId: demo.clientId, draftId });
    expect(draft?.status).toBe("launched");
    expect(draft?.items.map((item) => item.adStatus)).toEqual(["active", "active", "active"]);
    expect(draft?.items.every((item) => /^\d+$/.test(item.platformAdId ?? ""))).toBe(true);

    clock = new Date("2026-11-20T06:30:00Z");
    await sweep();
    const measured = await state(actionId);
    expect(["verified", "no_effect"]).toContain(measured.status);
    expect(measured.events.find((event) => event.type === "measured")?.payload).toMatchObject({
      query_id: "matched_rev_by_campaign",
      before: { from: "2026-10-22", to: "2026-11-05" },
      after: { from: "2026-11-05", to: "2026-11-19" },
    });
  });

  it("stops a batch at the ad Meta refuses and reports exactly the ads that went live", async () => {
    clock = new Date("2026-11-06T06:30:00Z");
    await mocks.request("/_admin/scenario/demo", { method: "POST" });
    activations = 0;
    failActivation = 3;
    const { draftId, itemIds } = await draftWithAds(4);
    const actionId = await submitAndApprove(draftId);
    await sweep();
    failActivation = null;

    const failed = await state(actionId);
    expect(failed.status).toBe("failed");
    const draft = await adDraftById(demo.database.db, { clientId: demo.clientId, draftId });
    const live = draft?.items.filter((item) => item.adStatus === "active") ?? [];
    expect(live.map((item) => item.id)).toEqual(itemIds.slice(0, 2));
    const report = failed.events.find((event) => event.type === "execution_failed");
    expect(report?.payload).toMatchObject({ outcome: "refused" });
    const note = z.object({ note: z.string() }).parse(report?.payload).note;
    expect(note).toContain(`stopped at ad ${itemIds[2] ?? ""}`);
    expect(note).toContain(`Went live: ${live.map((item) => `${item.id} as ${item.platformAdId ?? ""}`).join(", ")}.`);
    expect(draft?.status).toBe("draft");
    expect(draft?.items.filter((item) => item.adStatus === "paused").map((item) => item.id)).toEqual(itemIds.slice(2));
  });

  it("leaves a launch alone while another execution of it is still running", async () => {
    clock = new Date("2026-11-06T07:30:00Z");
    await mocks.request("/_admin/scenario/demo", { method: "POST" });
    const { draftId } = await draftWithAds(1);
    const actionId = await submitAndApprove(draftId);
    const during = await holdingAction(demo.database.db, { clientId: demo.clientId, actionId }, async () => {
      await sweep();
      return (await state(actionId)).status;
    });
    expect(during).toBe("approved");
    expect(await metaWrites()).toEqual([]);
    await sweep();
    expect((await state(actionId)).status).toBe("measuring");
  });

  it("waits while Meta processes a video, then launches it on a later sweep without uploading it again", async () => {
    clock = new Date("2026-11-06T09:30:00Z");
    await mocks.request("/_admin/scenario/demo", { method: "POST" });
    const { draftId } = await draftWithAds(2, "slow reel");
    const actionId = await submitAndApprove(draftId);
    await sweep();
    const waiting = await state(actionId);
    expect(waiting.status).toBe("executing");
    expect(waiting.events.map((event) => event.payload)).toContainEqual(
      expect.objectContaining({ kind: "launch_waiting" }),
    );
    expect((await metaWrites()).map((write) => write.path.split("/").at(-1))).toEqual(["advideos"]);

    clock = new Date("2026-11-06T11:00:00Z");
    await sweep();
    expect((await state(actionId)).status).toBe("measuring");
    const paths = (await metaWrites()).map((write) => write.path.split("/").at(-1));
    expect(paths.filter((path) => path === "advideos")).toHaveLength(1);
    expect(paths.filter((path) => path === "ads")).toHaveLength(2);
  });

  it("gives up after the allowed waits and says which ads were made", async () => {
    clock = new Date("2026-11-06T13:30:00Z");
    await mocks.request("/_admin/scenario/demo", { method: "POST" });
    const { draftId } = await draftWithAds(1, "slow reel");
    const actionId = await submitAndApprove(draftId);
    const ref = { clientId: demo.clientId, actionId };
    for (let wait = 0; wait < LIMITS.adLaunchWaits; wait += 1) {
      await addNote(demo.database.db, ref, { payload: { kind: LAUNCH_WAITING_NOTE, note: "earlier" }, at: clock });
    }
    await sweep();
    const failed = await state(actionId);
    expect(failed.status).toBe("failed");
    const report = failed.events.find((event) => event.type === "execution_failed");
    expect(report?.payload).toMatchObject({
      note: expect.stringMatching(
        /^stopped after 24 attempts\..*Last confirmed live: none\. Last confirmed paused: none\. .*check Ads Manager\.$/,
      ),
    });
  });

  it("declining the launch declines the draft and writes nothing to Meta", async () => {
    clock = new Date("2026-11-07T06:30:00Z");
    await mocks.request("/_admin/scenario/demo", { method: "POST" });
    const { draftId } = await draftWithAds(1);
    const submitted = await submitAdDraft(demo.database.db, { clientId: demo.clientId, draftId, actor });
    if (submitted.kind !== "submitted") throw new Error("not submitted");
    const ref = { clientId: demo.clientId, actionId: submitted.actionId };
    const decision = { kind: "decline", reason: "not_now" } as const;
    expect(await decideAction(demo.database.db, { ref, actor, decision }, clock)).toBe("recorded");
    await sweep();
    expect((await adDraftById(demo.database.db, { clientId: demo.clientId, draftId }))?.status).toBe("declined");
    expect(await metaWrites()).toEqual([]);
  });
});
