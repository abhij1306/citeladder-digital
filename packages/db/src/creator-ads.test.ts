import type { DeliverableChange, UsageRights } from "@citeladder/core";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addAdItems, createAdDraft, insertAdAssets, type Actor } from "./ad-drafts.ts";
import { launchBatch, submitAdDraft } from "./ad-launch.ts";
import { createClient } from "./clients.ts";
import { creatorVisuals, deliverableForAds, launchedAds } from "./creator-ads.ts";
import {
  addDeliverable,
  bookCreator,
  changeDeliverable,
  createCreator,
  createCreatorCampaign,
  submitDeliverableFile,
  type Saved,
} from "./creators.ts";
import { adDraftItems, users } from "./schema.ts";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "./test-database.ts";

const adminUrl = testDatabaseUrl();
const actor: Actor = { id: "6b0d6c1e-9b1f-4c55-8f3e-2a8d4f1c7e94", email: "marketer@example.com" };
const ASSET = "0a5d1b8e-4444-4c55-8f3e-2a8d4f1c7e94";
const ITEM = "0a5d1b8e-5555-4c55-8f3e-2a8d4f1c7e94";
const OPEN: UsageRights = { kind: "paid_ads", starts_on: "2020-01-01", ends_on: null, proof: "Contract 4" };
const ENDED: UsageRights = { ...OPEN, ends_on: "2020-02-01" };
const LATER: UsageRights = { ...OPEN, starts_on: "2999-01-01" };
const NOT_GRANTED = "The creator has not allowed this content in paid ads.";
const HAS_ENDED = "The creator's ad rights for this content ended 1 Feb 2020.";

function idOf(saved: Saved): string {
  if (saved.kind !== "saved") throw new Error(`expected a saved row, got ${saved.kind}`);
  return saved.id;
}

describe.skipIf(adminUrl === undefined)("creator content in ads", () => {
  let database: TestDatabase;
  let clientId: string;
  let otherClient: string;
  let deliverableId: string;
  const change = async (value: DeliverableChange) =>
    idOf(await changeDeliverable(database.db, { clientId, actor, deliverableId, change: value }));
  const rights = (value: UsageRights) => change({ kind: "rights", rights: value });

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    clientId = `${database.prefix}_a`;
    otherClient = `${database.prefix}_b`;
    for (const slug of [clientId, otherClient]) {
      await createClient(database.db, { client: { slug, name: slug }, actor: "test" });
    }
    await database.db.insert(users).values({ id: actor.id, email: actor.email, name: "Marketer", role: "marketer" });
    const by = { clientId, actor };
    const creatorId = idOf(
      await createCreator(database.db, {
        ...by,
        creator: { name: "Meera", platform: "instagram", handle: "meera", followers: null, niche: null },
      }),
    );
    const campaignId = idOf(
      await createCreatorCampaign(database.db, {
        ...by,
        campaign: {
          name: "Quilts",
          kind: "ugc",
          brief: "Show the quilt on a real bed.",
          product_id: null,
          starts_on: "2026-11-10",
          ends_on: "2026-11-30",
        },
      }),
    );
    const terms = { fee_paise: 0, product_cost_paise: 0, coupon_code: null, payment: "agreed" } as const;
    const bookingId = idOf(await bookCreator(database.db, { ...by, campaignId, creatorId, terms }));
    deliverableId = idOf(
      await addDeliverable(database.db, { ...by, bookingId, deliverable: { kind: "photo", due_on: "2026-11-20" } }),
    );
  });

  afterAll(() => database.close());

  it("needs approval, a file and current ad rights before content becomes an ad", async () => {
    const check = (id = clientId) => deliverableForAds(database.db, { clientId: id, deliverableId });
    expect(await check()).toMatchObject({ kind: "refused", reason: "Approve this content before using it in an ad." });
    const assetRef = `creator-content/${clientId}/${deliverableId}.png`;
    idOf(await submitDeliverableFile(database.db, { clientId, actor, deliverableId, assetRef }));
    await change({ kind: "approve", disclosure_checked: true, seen: { asset_ref: assetRef, post_url: null } });
    expect(await check()).toEqual({ kind: "refused", reason: NOT_GRANTED });
    await rights(LATER);
    expect(await check()).toMatchObject({ reason: "The creator allows this content in ads only from 1 Jan 2999." });
    await rights(ENDED);
    expect(await check()).toEqual({ kind: "refused", reason: HAS_ENDED });
    await rights(OPEN);
    expect(await check()).toEqual({ kind: "ready", assetRef });
    expect(await check(otherClient)).toEqual({ kind: "not_found" });
  });

  it("checks the rights again when the draft is sent and when the ad launches", async () => {
    const draftId = await createAdDraft(database.db, {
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
    const scope = { clientId, draftId };
    const storageRef = `ad-assets/${clientId}/${ASSET}.png`;
    const assets = [
      { origin: "upload", id: ASSET, kind: "image", storageRef, fileName: null, coverRef: null },
    ] as const;
    expect(await insertAdAssets(database.db, { ...scope, actor, assets, deliverableId })).toBe("saved");
    await addAdItems(database.db, {
      ...scope,
      actor,
      replace: false,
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
    });
    expect((await creatorVisuals(database.db, scope)).get(ASSET)).toEqual({
      creator: "Meera",
      rights: { kind: "allowed", endsOn: null, expiring: false },
    });

    await rights({ kind: "none" });
    expect(await submitAdDraft(database.db, { ...scope, actor })).toEqual({ kind: "no_rights", reason: NOT_GRANTED });
    await rights(OPEN);
    const submitted = await submitAdDraft(database.db, { ...scope, actor });
    const actionId = submitted.kind === "submitted" ? submitted.actionId : "";
    expect(submitted.kind).toBe("submitted");

    await rights(ENDED);
    const batch = { ...scope, actionId, itemIds: [ITEM] };
    expect(await launchBatch(database.db, batch)).toEqual({ kind: "drifted", note: HAS_ENDED });
    await rights(OPEN);
    expect((await launchBatch(database.db, batch)).kind).toBe("ready");

    expect(await launchedAds(database.db, clientId)).toEqual(new Map());
    await database.db.update(adDraftItems).set({ adStatus: "active" }).where(eq(adDraftItems.id, ITEM));
    expect(await launchedAds(database.db, clientId)).toEqual(
      new Map([[deliverableId, [{ itemId: ITEM, draftId, headline: "Sleep cooler" }]]]),
    );
  });
});
