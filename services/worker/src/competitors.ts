import { competitorAssetKey, type AssetStore } from "@citeladder/adapters/asset-store";
import { SYSTEM_ACTOR } from "@citeladder/core";
import { insertCompetitorAds, upsertCompetitors, type Database } from "@citeladder/db";
import { solidPng, type DemoCompetitorData } from "@citeladder/mocks-server/competitors";

export type CompetitorSeedResult = { readonly competitors: number; readonly ads: number; readonly checks: number };

export async function seedDemoCompetitors(
  deps: { readonly db: Database; readonly assets: AssetStore },
  input: { readonly clientId: string; readonly data: DemoCompetitorData },
): Promise<CompetitorSeedResult> {
  const { db, assets } = deps;
  const { clientId, data } = input;
  const competitors = await upsertCompetitors(db, {
    clientId,
    rows: data.competitors.map((competitor) => ({
      id: competitor.id,
      name: competitor.name,
      fbPageId: competitor.fbPageId,
      igHandle: competitor.igHandle,
      website: competitor.website,
      source: competitor.source,
    })),
  });
  const keyed = data.ads.map((ad) => ({
    ad,
    key: competitorAssetKey({ clientId, adId: ad.id, contentType: "image/png" }),
  }));
  await Promise.all(
    keyed.map(({ ad, key }) => assets.put(key, { body: solidPng(ad.color), contentType: "image/png" })),
  );
  const saved = await insertCompetitorAds(db, {
    clientId,
    ads: keyed.map(({ ad, key }) => ({
      id: ad.id,
      competitorId: ad.competitorId,
      source: "manual" as const,
      externalRef: ad.adUrl,
      platform: ad.platform,
      format: ad.format,
      firstSeen: ad.firstSeen,
      startDate: ad.startDate,
      lastSeenActive: ad.lastSeenActive,
      status: ad.status,
      copyText: ad.copyText,
      assetRef: key,
      landingUrl: ad.landingUrl,
      tags: { ...ad.tags, angles: [...ad.tags.angles] },
      capturedBy: SYSTEM_ACTOR,
    })),
    checks: data.checks.map((check) => ({
      id: check.id,
      competitorAdId: check.adId,
      checkedAt: new Date(check.checkedAt),
      status: check.status,
      source: "manual" as const,
      checkedBy: SYSTEM_ACTOR,
    })),
  });
  return { competitors, ads: saved.ads, checks: saved.checks };
}
