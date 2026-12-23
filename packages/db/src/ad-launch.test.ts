import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { actionBoard, actionDetail } from "./action-board.ts";
import { addAdItem, adDraftById, createAdDraft, insertAdAssets, setAdAssetCover, type Actor } from "./ad-drafts.ts";
import { launchBatch, submitAdDraft } from "./ad-launch.ts";
import { createClient } from "./clients.ts";
import { users } from "./schema.ts";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "./test-database.ts";

const adminUrl = testDatabaseUrl();
const actor: Actor = { id: "6b0d6c1e-9b1f-4c55-8f3e-2a8d4f1c7e92", email: "marketer@example.com" };
const ASSET = "0a5d1b8e-4444-4c55-8f3e-2a8d4f1c7e90";
const ITEM = "0a5d1b8e-5555-4c55-8f3e-2a8d4f1c7e90";

describe.skipIf(adminUrl === undefined)("ad draft launch", () => {
  let database: TestDatabase;
  let clientA: string;
  let clientB: string;

  const newDraft = () =>
    createAdDraft(database.db, {
      clientId: clientA,
      actor,
      draft: {
        brief: { text: "Cotton quilts", product_id: null },
        briefActionId: null,
        campaignRef: "meta:120000001001",
        adSetRef: "meta:120000002001",
        placement: "automatic",
      },
    });

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    clientA = `${database.prefix}_a`;
    clientB = `${database.prefix}_b`;
    for (const slug of [clientA, clientB]) {
      await createClient(database.db, { client: { slug, name: slug }, actor: "test" });
    }
    await database.db.insert(users).values({ id: actor.id, email: actor.email, name: "Marketer", role: "marketer" });
  });

  afterAll(() => database.close());

  it("refuses an empty draft and another client's draft, then submits once as a launch_ads Action", async () => {
    const draftId = await newDraft();
    expect(await submitAdDraft(database.db, { clientId: clientA, draftId, actor })).toEqual({ kind: "empty" });
    const storageRef = `ad-assets/${clientA}/${ASSET}.png`;
    const scope = { clientId: clientA, draftId };
    await insertAdAssets(database.db, {
      ...scope,
      actor,
      assets: [{ origin: "upload", id: ASSET, kind: "image", storageRef, fileName: null, coverRef: null }],
    });
    await addAdItem(database.db, {
      ...scope,
      actor,
      item: {
        id: ITEM,
        assetId: ASSET,
        primaryText: "Soft cotton",
        headline: "Sleep cooler",
        description: "Free delivery",
        url: "https://shop.example/p",
        utm: "utm_content=ad",
        score: { kind: "not_enough_history", ads: 3 },
        critique: null,
      },
    });
    expect(await submitAdDraft(database.db, { clientId: clientB, draftId, actor })).toEqual({ kind: "not_found" });
    const submitted = await submitAdDraft(database.db, { ...scope, actor });
    expect(submitted.kind).toBe("submitted");
    const actionId = submitted.kind === "submitted" ? submitted.actionId : "";
    expect(await submitAdDraft(database.db, { ...scope, actor })).toEqual({ kind: "not_found" });
    const draft = await adDraftById(database.db, scope);
    expect(draft).toMatchObject({ status: "in_review", launchActionId: actionId });
    const board = await actionBoard(database.db, { clientId: clientA, now: new Date() });
    expect(board.rows.find((row) => row.id === actionId)).toMatchObject({ fromAdDraft: true, skillTitle: null });
    expect(await actionDetail(database.db, { clientId: clientA, actionId })).toMatchObject({
      fromAdDraft: true,
      finding: `1 assembled ad from an ad draft goes into ad set ${draft?.adSetRef ?? ""}: created paused, read back, then activated.`,
    });

    const batch = await launchBatch(database.db, { ...scope, actionId, itemIds: [ITEM] });
    expect(batch).toMatchObject({ kind: "ready", items: [{ id: ITEM, assetKind: "image", storageRef }] });
    expect(await launchBatch(database.db, { clientId: clientB, draftId, actionId, itemIds: [ITEM] })).toMatchObject({
      kind: "drifted",
    });
    expect(
      await launchBatch(database.db, { ...scope, actionId, itemIds: [ITEM, "0a5d1b8e-6666-4c55-8f3e-2a8d4f1c7e90"] }),
    ).toMatchObject({ kind: "drifted", note: "1 approved ads are gone or lost their accepted visual" });
  });

  it("sends a video ad only once the video has a cover image", async () => {
    const draftId = await newDraft();
    const scope = { clientId: clientA, draftId };
    const video = "0a5d1b8e-7777-4c55-8f3e-2a8d4f1c7e90";
    await insertAdAssets(database.db, {
      ...scope,
      actor,
      assets: [
        {
          origin: "upload",
          id: video,
          kind: "video",
          storageRef: `ad-assets/${clientA}/${video}.mp4`,
          fileName: null,
          coverRef: null,
        },
      ],
    });
    await addAdItem(database.db, {
      ...scope,
      actor,
      item: {
        id: "0a5d1b8e-8888-4c55-8f3e-2a8d4f1c7e90",
        assetId: video,
        primaryText: "Soft cotton",
        headline: "Sleep cooler",
        description: "Free delivery",
        url: "https://shop.example/p",
        utm: "utm_content=ad",
        score: { kind: "not_enough_history", ads: 3 },
        critique: null,
      },
    });
    expect(await submitAdDraft(database.db, { ...scope, actor })).toEqual({ kind: "unlaunchable" });
    expect((await adDraftById(database.db, scope))?.status).toBe("draft");
    const cover = { assetId: video, coverRef: `ad-assets/${clientA}/${video}-cover-1.jpg`, actor };
    expect(await setAdAssetCover(database.db, { clientId: clientB, draftId, ...cover })).toBe("not_found");
    expect(await setAdAssetCover(database.db, { ...scope, ...cover })).toBe("saved");
    expect((await submitAdDraft(database.db, { ...scope, actor })).kind).toBe("submitted");
    expect(await setAdAssetCover(database.db, { ...scope, ...cover })).toBe("not_found");
  });
});
