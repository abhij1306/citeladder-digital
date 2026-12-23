import { randomUUID } from "node:crypto";
import { LIMITS } from "@citeladder/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { actionBoard, actionDetail } from "./action-board.ts";
import {
  addAdItems,
  adDraftById,
  createAdDraft,
  insertAdAssets,
  removeAdItem,
  setAdAssetCover,
  type Actor,
  type NewAdItem,
} from "./ad-drafts.ts";
import { finishLaunch, launchBatch, submitAdDraft } from "./ad-launch.ts";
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

  const newDraft = (clientId = clientA) =>
    createAdDraft(database.db, {
      clientId,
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
    await addAdItems(database.db, {
      ...scope,
      actor,
      items: [
        {
          id: ITEM,
          assetId: ASSET,
          campaignRef: "meta:120000001001",
          adSetRef: "meta:120000002001",
          adSetName: null,
          primaryText: "Soft cotton",
          headline: "Sleep cooler",
          description: "Free delivery",
          url: "https://shop.example/p",
          utm: "utm_content=ad",
          score: { kind: "not_enough_history", ads: 3 },
          critique: null,
        },
      ],
      replace: false,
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

  it("measures a lead generation client's launch by cost per lead", async () => {
    const clientId = `${database.prefix}_l`;
    const client = { slug: clientId, name: clientId, businessModel: "lead_gen" } as const;
    await createClient(database.db, { client, actor: "test" });
    const scope = { clientId, draftId: await newDraft(clientId) };
    const assetId = randomUUID();
    const storageRef = `ad-assets/${clientId}/${assetId}.png`;
    await insertAdAssets(database.db, {
      ...scope,
      actor,
      assets: [{ origin: "upload", id: assetId, kind: "image", storageRef, fileName: null, coverRef: null }],
    });
    const item: NewAdItem = {
      id: randomUUID(),
      assetId,
      campaignRef: "meta:120000001001",
      adSetRef: "meta:120000002001",
      adSetName: null,
      primaryText: "Book a free visit",
      headline: "Plan your kitchen",
      description: "Free design visit",
      url: "https://shop.example/visit",
      utm: "utm_content=ad",
      score: { kind: "not_enough_history", ads: 3 },
      critique: null,
    };
    expect(await addAdItems(database.db, { ...scope, actor, items: [item], replace: false })).toBe("added");
    const submitted = await submitAdDraft(database.db, { ...scope, actor });
    const actionId = submitted.kind === "submitted" ? submitted.actionId : "";
    expect(await actionDetail(database.db, { clientId, actionId })).toMatchObject({
      measurement: {
        metric: "cost_per_lead_paise",
        query_id: "campaign_cost_per_lead",
        params: { campaigns: ["meta:120000001001"] },
      },
    });
  });

  it("adds a sheet of ads in one go, groups the launch by ad set and freezes the ads once sent", async () => {
    const draftId = await newDraft();
    const scope = { clientId: clientA, draftId };
    const assetId = randomUUID();
    const storageRef = `ad-assets/${clientA}/${assetId}.png`;
    await insertAdAssets(database.db, {
      ...scope,
      actor,
      assets: [{ origin: "upload", id: assetId, kind: "image", storageRef, fileName: "quilt.png", coverRef: null }],
    });
    const adOf = (adSet: string, campaign = "meta:120000001001"): NewAdItem => ({
      id: randomUUID(),
      assetId,
      campaignRef: campaign,
      adSetRef: adSet,
      adSetName: `Name of ${adSet}`,
      primaryText: "Soft cotton",
      headline: "Sleep cooler",
      description: "Free delivery",
      url: "https://shop.example/p",
      utm: "utm_content=ad",
      score: { kind: "not_enough_history", ads: 3 },
      critique: null,
    });
    const add = (items: readonly NewAdItem[], replace = false) =>
      addAdItems(database.db, { ...scope, actor, items, replace });
    const many = (count: number, adSet: string) => Array.from({ length: count }, () => adOf(adSet));

    expect(await add([adOf("meta:1"), { ...adOf("meta:1"), assetId: randomUUID() }])).toBe("asset_not_ready");
    expect(await add(many(LIMITS.metaAdsPerAdSet + 1, "meta:1"))).toBe("ad_set_full");
    expect((await adDraftById(database.db, scope))?.items).toEqual([]);
    expect(await add(many(LIMITS.metaAdsPerAdSet, "meta:1"))).toBe("added");
    expect(await add(many(1, "meta:1"))).toBe("ad_set_full");
    expect(await add([...many(LIMITS.metaAdsPerAdSet, "meta:2"), adOf("meta:3")])).toBe("full");

    const scored: NewAdItem = {
      ...adOf("meta:1"),
      score: {
        kind: "graded",
        score: 62,
        low: 51,
        high: 72,
        strength: "early",
        result: "orders",
        months: 12,
        parts: [{ trait: { kind: "format", value: "image" }, score: 62, ads: 4, results: 80 }],
      },
    };
    const sheet = [scored, adOf("meta:2", "meta:120000001002"), adOf("meta:1"), adOf("meta:3")];
    expect(await add(sheet, true)).toBe("added");
    const extra = sheet[3]?.id ?? "";
    expect(await removeAdItem(database.db, { ...scope, clientId: clientB, itemId: extra, actor })).toBe("not_found");
    expect(await removeAdItem(database.db, { ...scope, itemId: extra, actor })).toBe("removed");
    expect((await adDraftById(database.db, scope))?.items.map((item) => item.id)).toEqual(
      sheet.slice(0, 3).map((item) => item.id),
    );

    const submitted = await submitAdDraft(database.db, { ...scope, actor });
    const actionId = submitted.kind === "submitted" ? submitted.actionId : "";
    const detail = await actionDetail(database.db, { clientId: clientA, actionId });
    const ad = "Sleep cooler, Visual 1";
    expect(detail).toMatchObject({
      title: "Launch 3 ads in 2 ad sets on Meta",
      finding: "3 assembled ads from an ad draft go into 2 ad sets: created paused, read back, then activated.",
      measurement: { params: { campaigns: ["meta:120000001001", "meta:120000001002"] } },
      evidence: [
        {
          result: {
            creative_scores: [
              { ad, ad_set: "Name of meta:1", score: 62, likely: "51 to 72", strength: "early sign" },
              { ad, ad_set: "Name of meta:2", score: null, likely: null, strength: "too little data" },
              { ad, ad_set: "Name of meta:1", score: null, likely: null, strength: "too little data" },
            ],
          },
        },
      ],
    });
    expect(detail?.reasoning).toContain(
      "Creative scores run from 62 to 62, where 50 is this client's usual. 2 of 3 ads have no score.",
    );
    expect(detail?.proposal).toMatchObject({
      ad_sets: [
        {
          campaign: "meta:120000001001",
          ad_set: "meta:1",
          name: "Name of meta:1",
          items: [sheet[0]?.id, sheet[2]?.id],
        },
        { campaign: "meta:120000001002", ad_set: "meta:2", name: "Name of meta:2", items: [sheet[1]?.id] },
      ],
    });

    expect(await add([adOf("meta:3")], false)).toBe("sent_before");
    expect(await removeAdItem(database.db, { ...scope, itemId: sheet[0]?.id ?? "", actor })).toBe("sent_before");
    await finishLaunch(database.db, { ...scope, actionId, complete: false });
    expect((await adDraftById(database.db, scope))?.status).toBe("draft");
    expect(await add([adOf("meta:1")], true)).toBe("sent_before");
    expect(await removeAdItem(database.db, { ...scope, itemId: sheet[0]?.id ?? "", actor })).toBe("sent_before");
    expect((await adDraftById(database.db, scope))?.items).toHaveLength(3);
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
    await addAdItems(database.db, {
      ...scope,
      actor,
      items: [
        {
          id: "0a5d1b8e-8888-4c55-8f3e-2a8d4f1c7e90",
          assetId: video,
          campaignRef: "meta:120000001001",
          adSetRef: "meta:120000002001",
          adSetName: null,
          primaryText: "Soft cotton",
          headline: "Sleep cooler",
          description: "Free delivery",
          url: "https://shop.example/p",
          utm: "utm_content=ad",
          score: { kind: "not_enough_history", ads: 3 },
          critique: null,
        },
      ],
      replace: false,
    });
    expect(await submitAdDraft(database.db, { ...scope, actor })).toEqual({ kind: "unlaunchable" });
    expect((await adDraftById(database.db, scope))?.status).toBe("draft");
    const cover = { assetId: video, coverRef: `ad-assets/${clientA}/${video}-cover-1.jpg`, actor };
    expect(await setAdAssetCover(database.db, { clientId: clientB, draftId, ...cover })).toBe("not_found");
    expect(await setAdAssetCover(database.db, { ...scope, ...cover })).toBe("saved");
    const sent = await submitAdDraft(database.db, { ...scope, actor });
    expect(await setAdAssetCover(database.db, { ...scope, ...cover })).toBe("not_found");
    const actionId = sent.kind === "submitted" ? sent.actionId : "";
    await finishLaunch(database.db, { ...scope, actionId, complete: false });
    expect((await adDraftById(database.db, scope))?.status).toBe("draft");
    expect(await setAdAssetCover(database.db, { ...scope, ...cover })).toBe("not_found");
  });
});
