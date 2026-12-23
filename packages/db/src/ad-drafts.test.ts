import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addAdItems,
  adDraftById,
  adHistory,
  createAdDraft,
  decideAdAsset,
  generationUsage,
  insertAdAssets,
  listAdDrafts,
  mediaGeneratorConfig,
  saveCopy,
  setCopyWriting,
  setMediaGenerator,
  type Actor,
} from "./ad-drafts.ts";
import { createClient } from "./clients.ts";
import { users } from "./schema.ts";
import { createTestDatabase, pgErrorCode, testDatabaseUrl, type TestDatabase } from "./test-database.ts";

const adminUrl = testDatabaseUrl();
const actor: Actor = { id: "6b0d6c1e-9b1f-4c55-8f3e-2a8d4f1c7e90", email: "marketer@example.com" };
const ASSET_A = "0a5d1b8e-1111-4c55-8f3e-2a8d4f1c7e90";
const ASSET_B = "0a5d1b8e-2222-4c55-8f3e-2a8d4f1c7e90";
const ASSET_C = "0a5d1b8e-3333-4c55-8f3e-2a8d4f1c7e90";
const variant = (text: string) => ({ text, note: null });
const COPY = {
  primary_text: [variant("Soft cotton"), variant("Cooler nights"), variant("Washed linen")],
  headline: [variant("Sleep cooler"), variant("Soft cotton"), variant("King size")],
  description: [variant("Free delivery"), variant("Easy returns"), variant("Pre-washed")],
};

describe.skipIf(adminUrl === undefined)("ad drafts", () => {
  let database: TestDatabase;
  let clientA: string;
  let clientB: string;
  let draftId: string;

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    clientA = `${database.prefix}_a`;
    clientB = `${database.prefix}_b`;
    for (const slug of [clientA, clientB]) {
      await createClient(database.db, { client: { slug, name: slug }, actor: "test" });
    }
    await database.db.insert(users).values({ id: actor.id, email: actor.email, name: "Marketer", role: "marketer" });
    draftId = await createAdDraft(database.db, {
      clientId: clientA,
      actor,
      draft: {
        brief: { text: "Cotton quilts for hot nights", product_id: null },
        briefActionId: null,
        campaignRef: "meta:120000001001",
        adSetRef: "meta:120000002001",
        placement: "feeds",
      },
    });
  });

  afterAll(() => database.close());

  it("keeps drafts per client and refuses refs that are not Meta ids", async () => {
    expect((await listAdDrafts(database.db, clientA)).map((row) => row.id)).toEqual([draftId]);
    expect(await listAdDrafts(database.db, clientA, "launched")).toEqual([]);
    expect(await listAdDrafts(database.db, clientB)).toEqual([]);
    expect(await adDraftById(database.db, { clientId: clientB, draftId })).toBeNull();
    const bad = createAdDraft(database.db, {
      clientId: clientA,
      actor,
      draft: {
        brief: { text: "x", product_id: null },
        briefActionId: null,
        campaignRef: "google:1",
        adSetRef: "meta:1",
        placement: "feeds",
      },
    });
    await expect(bad.catch(pgErrorCode)).resolves.toBe("23514");
  });

  it("stores copy variants once written", async () => {
    expect(await setCopyWriting(database.db, { clientId: clientB, draftId })).toBe(false);
    expect(await setCopyWriting(database.db, { clientId: clientA, draftId })).toBe(true);
    expect(await setCopyWriting(database.db, { clientId: clientA, draftId })).toBe(false);
    await saveCopy(database.db, { clientId: clientA, draftId, copy: COPY });
    const draft = await adDraftById(database.db, { clientId: clientA, draftId });
    expect(draft?.copyState).toBe("ready");
    expect(draft?.copy?.headline.map((item) => item.text)).toEqual(["Sleep cooler", "Soft cotton", "King size"]);
    await saveCopy(database.db, { clientId: clientA, draftId, copy: { ...COPY, headline: COPY.primary_text } });
    const kept = await adDraftById(database.db, { clientId: clientA, draftId });
    expect(kept?.copy?.headline.map((item) => item.text)).toEqual(["Sleep cooler", "Soft cotton", "King size"]);
  });

  it("marks generated assets, needs a person to accept them and counts them against the month", async () => {
    await insertAdAssets(database.db, {
      clientId: clientA,
      draftId,
      actor,
      assets: [
        {
          origin: "upload",
          id: ASSET_A,
          kind: "image",
          storageRef: `ad-assets/${clientA}/${ASSET_A}.png`,
          fileName: null,
          coverRef: null,
        },
      ],
    });
    await insertAdAssets(database.db, {
      clientId: clientA,
      draftId,
      actor,
      assets: [ASSET_C, ASSET_B].map((id) => ({
        origin: "generated" as const,
        id,
        kind: "image" as const,
        storageRef: `ad-assets/${clientA}/${id}.png`,
        generatorKind: "api" as const,
        model: "mock-image-1",
        prompt: "A cotton quilt in morning light",
        costPaise: 5_000,
      })),
    });
    expect(await generationUsage(database.db, { clientId: clientA, at: new Date() })).toEqual({
      count: 2,
      paise: 10_000,
    });
    expect(await generationUsage(database.db, { clientId: clientB, at: new Date() })).toEqual({ count: 0, paise: 0 });
    const capped = await insertAdAssets(database.db, {
      clientId: clientA,
      draftId,
      actor,
      cap: {
        at: new Date(),
        config: {
          kind: "api",
          endpoint: "https://media.example.com/v1",
          model: "mock-image-1",
          secret_ref: "MEDIA_GENERATOR_API_KEY",
          monthly_count_cap: 2,
          monthly_paise_cap: 100_000,
          cost_per_generation_paise: 5_000,
        },
      },
      assets: [
        {
          origin: "generated",
          id: "0a5d1b8e-5555-4c55-8f3e-2a8d4f1c7e90",
          kind: "image",
          storageRef: `ad-assets/${clientA}/0a5d1b8e-5555-4c55-8f3e-2a8d4f1c7e90.png`,
          generatorKind: "api",
          model: "mock-image-1",
          prompt: "A cotton quilt in morning light",
          costPaise: 5_000,
        },
      ],
    });
    expect(capped).toBe("capped");
    const item = {
      id: "0a5d1b8e-4444-4c55-8f3e-2a8d4f1c7e90",
      assetId: ASSET_B,
      campaignRef: "meta:120000001001",
      adSetRef: "meta:120000002001",
      adSetName: null,
      primaryText: "Soft cotton",
      headline: "Sleep cooler",
      description: "Free delivery",
      url: "https://shop.example.com/p",
      utm: "utm_source=facebook",
      score: { kind: "not_enough_history" as const, ads: 0 },
      critique: null,
    };
    expect(await addAdItems(database.db, { clientId: clientA, draftId, actor, items: [item], replace: false })).toBe(
      "asset_not_ready",
    );
    expect(await decideAdAsset(database.db, { clientId: clientB, assetId: ASSET_B, actor, decision: "accept" })).toBe(
      "not_found",
    );
    expect(await decideAdAsset(database.db, { clientId: clientA, assetId: ASSET_B, actor, decision: "accept" })).toBe(
      "decided",
    );
    expect(await decideAdAsset(database.db, { clientId: clientA, assetId: ASSET_C, actor, decision: "discard" })).toBe(
      "decided",
    );
    expect(await addAdItems(database.db, { clientId: clientA, draftId, actor, items: [item], replace: false })).toBe(
      "added",
    );
    expect(
      await addAdItems(database.db, {
        clientId: clientA,
        draftId,
        actor,
        items: [{ ...item, assetId: ASSET_C }],
        replace: false,
      }),
    ).toBe("asset_not_ready");
    expect(await addAdItems(database.db, { clientId: clientB, draftId, actor, items: [item], replace: false })).toBe(
      "not_found",
    );
    const draft = await adDraftById(database.db, { clientId: clientA, draftId });
    expect(draft?.assets.map((asset) => asset.id)).toEqual([ASSET_A, ASSET_B, ASSET_C]);
    expect(draft?.assets.map((asset) => [asset.origin, asset.accepted, asset.discarded])).toEqual([
      ["upload", true, false],
      ["generated", true, false],
      ["generated", false, true],
    ]);
    expect(draft?.items).toEqual([
      expect.objectContaining({ assetId: ASSET_B, adStatus: "paused", score: { kind: "not_enough_history", ads: 0 } }),
    ]);
  });

  it("reads the install generator as none until one is set and enabled", async () => {
    expect(await mediaGeneratorConfig(database.db)).toEqual({ kind: "none" });
    const mcp = {
      kind: "mcp" as const,
      endpoint: "https://mcp.example.com/mcp",
      tool: "generate_image",
      model: "mock-mcp-image",
      secret_ref: "MEDIA_GENERATOR_TOKEN",
      monthly_count_cap: 4,
      monthly_paise_cap: 20_000,
      cost_per_generation_paise: 5_000,
    };
    await setMediaGenerator(database.db, mcp);
    expect(await mediaGeneratorConfig(database.db)).toEqual(mcp);
    await setMediaGenerator(database.db, { kind: "none" });
    expect(await mediaGeneratorConfig(database.db)).toEqual({ kind: "none" });
  });

  it("counts past ads whose campaigns have matched orders", async () => {
    const schema = `c_${clientA}`;
    await database.db.$client.unsafe(`
      insert into ${schema}.ad_daily (platform, campaign_id, ad_id, date, spend_paise, impressions, clicks, platform_orders, platform_revenue_paise)
      values ('meta', '1', 'a1', current_date - 3, 10000, 100, 5, 0, 0),
             ('meta', '1', 'a2', current_date - 3, 10000, 100, 5, 0, 0),
             ('meta', '2', 'a3', current_date - 3, 10000, 100, 5, 0, 0),
             ('meta', '1', 'old', current_date - 500, 10000, 100, 5, 0, 0);
      insert into ${schema}.orders (order_id, created_at, total_paise, discount_paise, currency, financial_status)
      values ('o1', now() - interval '2 days', 80000, 0, 'INR', 'paid');
      insert into ${schema}.order_attribution (order_id, channel, platform, campaign_id, method, landing_source)
      values ('o1', 'meta_ads', 'meta', '1', 'utm', 'social');
    `);
    const history = await adHistory(database.db, { clientId: clientA, timeZone: "Asia/Kolkata", at: new Date() });
    expect(history).toEqual([
      { campaign: "meta:1", matchedReturn: 4 },
      { campaign: "meta:1", matchedReturn: 4 },
    ]);
  });
});
