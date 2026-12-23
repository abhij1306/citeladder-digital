import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient } from "./clients.ts";
import { competitorAdsBoard } from "./competitor-board.ts";
import {
  addCompetitor,
  captureCompetitorAd,
  competitorAdAssetRef,
  CompetitorAdDateError,
  CompetitorAdExistsError,
  CompetitorNotFoundError,
  recordCompetitorAdCheck,
  savePulledCompetitorAds,
  updateCompetitor,
  upsertCompetitors,
} from "./competitor-ads.ts";
import { createTestDatabase, pgErrorCode, testDatabaseUrl, type TestDatabase } from "./test-database.ts";

const adminUrl = testDatabaseUrl();
const USER = "6b0d6c1e-9b1f-4c55-8f3e-2a8d4f1c7e90";
const LATE_EVENING_UTC = new Date("2026-11-27T20:00:00Z");

describe.skipIf(adminUrl === undefined)("competitor ad records", () => {
  let database: TestDatabase;
  let clientA: string;
  let clientB: string;
  let competitorA: string;
  let competitorB: string;

  const competitorId = async (clientId: string) => {
    const [row] = await database.db.$client<{ id: string }[]>`
      select id from core.competitors where client_id = ${clientId}`;
    return row?.id ?? "";
  };
  const adRow = async (id: string) => {
    const [row] = await database.db.$client<
      { status: string; first_seen: string; last_seen_active: string | null; checks: number }[]
    >`select status, first_seen::text, last_seen_active::text,
        (select count(*)::int from core.competitor_ad_checks k where k.competitor_ad_id = a.id) as checks
      from core.competitor_ads a where id = ${id}`;
    return row;
  };

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    clientA = `${database.prefix}_a`;
    clientB = `${database.prefix}_b`;
    for (const slug of [clientA, clientB]) {
      await createClient(database.db, { client: { slug, name: slug }, actor: "test" });
      await upsertCompetitors(database.db, {
        clientId: slug,
        rows: [{ name: "Rival Linen Co", fbPageId: "300000000001", igHandle: null, website: null, source: "manual" }],
      });
    }
    competitorA = await competitorId(clientA);
    competitorB = await competitorId(clientB);
  });

  afterAll(() => database.close());

  const capture = (competitor: string, adUrl: string) => ({
    competitorId: competitor,
    adUrl,
    platform: "instagram" as const,
    format: "image" as const,
    startDate: "2026-11-01",
    copyText: "Winter quilts at a lighter price.",
    landingUrl: null,
  });

  it("adds and edits a competitor inside its own client, one row per name", async () => {
    const slug = `${database.prefix}_c`;
    await createClient(database.db, { client: { slug, name: slug }, actor: "test" });
    const profile = { name: "Cosy Weave", fbPageId: null, igHandle: "cosyweave", website: "https://cosyweave.example" };
    const id = (await addCompetitor(database.db, { clientId: slug, profile })) ?? "";
    expect(await addCompetitor(database.db, { clientId: slug, profile })).toBeNull();
    const other = (await addCompetitor(database.db, { clientId: slug, profile: { ...profile, name: "Nest" } })) ?? "";
    const edited = { ...profile, fbPageId: "300000000002", igHandle: null };
    const edit = (clientId: string, competitorId: string) =>
      updateCompetitor(database.db, { clientId, competitorId, profile: edited });
    expect(await edit(clientA, id)).toBe("not_found");
    expect(await edit(slug, other)).toBe("name_taken");
    expect(await edit(slug, id)).toBe("saved");
    const board = await competitorAdsBoard(database.db, { clientId: slug, today: "2026-11-30" });
    expect(board.competitors).toEqual([
      { id, ...edited },
      { id: other, ...profile, name: "Nest" },
    ]);
  });

  it("captures a manual ad with its first check on the client's local day", async () => {
    const id = await captureCompetitorAd(database.db, {
      clientId: clientA,
      capture: capture(competitorA, "https://www.facebook.com/ads/library/?id=1"),
      assetRef: `competitor-ads/${clientA}/6b0d6c1e-9b1f-4c55-8f3e-2a8d4f1c7e91.png`,
      userId: USER,
      at: LATE_EVENING_UTC,
    });
    expect(await adRow(id)).toEqual({
      status: "running",
      first_seen: "2026-11-28",
      last_seen_active: "2026-11-28",
      checks: 1,
    });
    await recordCompetitorAdCheck(database.db, {
      clientId: clientA,
      adId: id,
      status: "stopped",
      at: new Date("2026-12-03T05:00:00Z"),
      by: { source: "manual", userId: USER },
    });
    expect(await adRow(id)).toMatchObject({ status: "stopped", last_seen_active: "2026-11-28", checks: 2 });
    await recordCompetitorAdCheck(database.db, {
      clientId: clientA,
      adId: id,
      status: "running",
      at: new Date("2026-11-29T05:00:00Z"),
      by: { source: "manual", userId: USER },
    });
    expect(await adRow(id)).toMatchObject({ status: "stopped", last_seen_active: "2026-11-29", checks: 3 });
  });

  it("refuses a second capture of the same ad and a start date after the capture day", async () => {
    const again = captureCompetitorAd(database.db, {
      clientId: clientA,
      capture: capture(competitorA, "https://www.facebook.com/ads/library/?id=1"),
      assetRef: null,
      userId: USER,
      at: LATE_EVENING_UTC,
    });
    await expect(again).rejects.toThrow(CompetitorAdExistsError);
    const future = captureCompetitorAd(database.db, {
      clientId: clientA,
      capture: { ...capture(competitorA, "https://www.facebook.com/ads/library/?id=9"), startDate: "2026-11-29" },
      assetRef: null,
      userId: USER,
      at: LATE_EVENING_UTC,
    });
    await expect(future).rejects.toThrow(CompetitorAdDateError);
  });

  it("refuses a competitor of another client and keeps assets scoped to their client", async () => {
    await expect(
      captureCompetitorAd(database.db, {
        clientId: clientA,
        capture: capture(competitorB, "https://www.facebook.com/ads/library/?id=2"),
        assetRef: null,
        userId: USER,
        at: LATE_EVENING_UTC,
      }),
    ).rejects.toThrow(CompetitorNotFoundError);
    const id = await captureCompetitorAd(database.db, {
      clientId: clientB,
      capture: capture(competitorB, "https://www.facebook.com/ads/library/?id=3"),
      assetRef: `competitor-ads/${clientB}/6b0d6c1e-9b1f-4c55-8f3e-2a8d4f1c7e92.png`,
      userId: USER,
      at: LATE_EVENING_UTC,
    });
    expect(await competitorAdAssetRef(database.db, { clientId: clientB, adId: id })).toContain(clientB);
    expect(await competitorAdAssetRef(database.db, { clientId: clientA, adId: id })).toBeNull();
  });

  it("upserts pulled ads by external ref and logs a source check for each pull", async () => {
    const pulled = {
      externalRef: "780000000001",
      platform: "facebook" as const,
      format: "image" as const,
      landingUrl: null,
      imageUrl: null,
      startDate: "2026-10-01",
      lastSeenActive: "2026-11-29",
      status: "running" as const,
      copyText: "Percale bed cover sets.",
    };
    const save = (lastSeenActive: string, status: "running" | "stopped", at = "2026-11-30T01:00:00Z") =>
      savePulledCompetitorAds(database.db, {
        clientId: clientA,
        competitorId: competitorA,
        source: "meta_api",
        ads: [
          { ...pulled, lastSeenActive, status },
          { ...pulled, lastSeenActive, status },
        ],
        coverage: "partial",
        at: new Date(at),
      }).then((pull) => pull.saved);
    expect(await save("2026-11-29", "running")).toBe(1);
    expect(await save("2026-11-20", "stopped")).toBe(1);
    expect(await save("2026-11-28", "running", "2026-11-29T01:00:00Z")).toBe(1);
    const [row] = await database.db.$client<{ id: string }[]>`
      select id from core.competitor_ads where client_id = ${clientA} and external_ref = '780000000001'`;
    expect(await adRow(row?.id ?? "")).toEqual({
      status: "stopped",
      first_seen: "2026-11-30",
      last_seen_active: "2026-11-29",
      checks: 3,
    });
  });

  it("stops ads a full pull no longer lists, and re-checks ads captured by hand instead of repeating them", async () => {
    const slug = `${database.prefix}_d`;
    await createClient(database.db, { client: { slug, name: slug }, actor: "test" });
    const profile = { name: "Rival", fbPageId: "300000000001", igHandle: null, website: null };
    const competitor = (await addCompetitor(database.db, { clientId: slug, profile })) ?? "";
    const byHand = await captureCompetitorAd(database.db, {
      clientId: slug,
      capture: capture(competitor, "https://www.facebook.com/ads/library/?id=9003"),
      assetRef: null,
      userId: USER,
      at: LATE_EVENING_UTC,
    });
    const pull = (refs: readonly string[], coverage: "every_active_ad" | "partial", day: string) =>
      savePulledCompetitorAds(database.db, {
        clientId: slug,
        competitorId: competitor,
        source: "provider",
        coverage,
        at: new Date(`${day}T01:00:00Z`),
        ads: refs.map((externalRef) => ({
          externalRef,
          platform: "facebook",
          format: "video",
          startDate: "2026-11-01",
          lastSeenActive: day,
          status: "running",
          copyText: null,
          landingUrl: "https://rival.example",
          imageUrl: null,
        })),
      });
    const first = await pull(["9001", "9002", "9003"], "every_active_ad", "2026-11-29");
    expect(first).toMatchObject({ saved: 2, stopped: 0 });
    expect(first.withoutAsset.map((ad) => ad.externalRef).toSorted()).toEqual(["9001", "9002"]);
    expect(await adRow(byHand)).toMatchObject({ status: "running", last_seen_active: "2026-11-29", checks: 2 });
    expect(await pull(["9001"], "partial", "2026-11-30")).toMatchObject({ saved: 1, stopped: 0 });
    expect(await pull(["9001"], "every_active_ad", "2026-12-01")).toMatchObject({ saved: 1, stopped: 1 });
    expect(await pull(["9001"], "every_active_ad", "2026-12-02")).toMatchObject({ saved: 1, stopped: 0 });
    expect(await pull([], "every_active_ad", "2026-12-01")).toMatchObject({ saved: 0, stopped: 0 });
    const board = await competitorAdsBoard(database.db, { clientId: slug, today: "2026-12-02" });
    const shown = new Map(board.ads.map((ad) => [ad.adUrl, ad.status]));
    expect(shown.get("https://www.facebook.com/ads/library/?id=9001")).toBe("running");
    expect(shown.get("https://www.facebook.com/ads/library/?id=9002")).toBe("stopped");
    expect(board.ads).toHaveLength(3);
    expect(await pull([], "every_active_ad", "2026-12-03")).toMatchObject({ saved: 0, stopped: 1 });
  });

  it("keeps one row per ad when the feed changes", async () => {
    const slug = `${database.prefix}_e`;
    await createClient(database.db, { client: { slug, name: slug }, actor: "test" });
    const profile = { name: "Rival", fbPageId: "300000000001", igHandle: null, website: null };
    const competitorId = (await addCompetitor(database.db, { clientId: slug, profile })) ?? "";
    const pull = (source: "meta_api" | "provider", refs: readonly string[]) =>
      savePulledCompetitorAds(database.db, {
        clientId: slug,
        competitorId,
        source,
        coverage: "every_active_ad",
        at: new Date("2026-11-29T01:00:00Z"),
        ads: refs.map((externalRef) => ({
          externalRef,
          platform: "facebook",
          format: null,
          startDate: "2026-11-01",
          lastSeenActive: "2026-11-29",
          status: "running",
          copyText: "Percale",
          landingUrl: null,
          imageUrl: null,
        })),
      });
    await pull("meta_api", ["9101", "9102"]);
    await pull("provider", ["9101", "9103"]);
    const rows = await database.db.$client<{ external_ref: string; source: string }[]>`
      select external_ref, source from core.competitor_ads where client_id = ${slug} order by external_ref`;
    expect(rows.map((row) => [row.external_ref, row.source])).toEqual([
      ["9101", "provider"],
      ["9102", "meta_api"],
      ["9103", "provider"],
    ]);
  });

  it("refuses rows the code never writes", async () => {
    const [ad] = await database.db.$client<{ id: string }[]>`
      select id from core.competitor_ads where client_id = ${clientA} limit 1`;
    const manualWithoutPerson = database.db.$client`
      insert into core.competitor_ad_checks (client_id, competitor_ad_id, checked_at, status, source)
      values (${clientA}, ${ad?.id ?? ""}, now(), 'running', 'manual')`;
    await expect(manualWithoutPerson).rejects.toSatisfy((error) => pgErrorCode(error) === "23514");
    const crossClient = database.db.$client`
      insert into core.competitor_ad_checks (client_id, competitor_ad_id, checked_at, status, source)
      values (${clientB}, ${ad?.id ?? ""}, now(), 'running', 'meta_api')`;
    await expect(crossClient).rejects.toSatisfy((error) => pgErrorCode(error) === "23503");
    const badAsset = database.db.$client`
      update core.competitor_ads set asset_ref = '../secrets.png' where id = ${ad?.id ?? ""}`;
    await expect(badAsset).rejects.toSatisfy((error) => pgErrorCode(error) === "23514");
  });
});
