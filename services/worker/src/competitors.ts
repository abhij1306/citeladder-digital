import { createHash } from "node:crypto";
import { competitorAssetKey, type AssetStore } from "@citeladder/adapters/asset-store";
import { SYSTEM_ACTOR } from "@citeladder/core";
import { competitorIdsByName, insertCompetitorAds, upsertCompetitors, type Database } from "@citeladder/db";
import { solidPng, type DemoCompetitorData } from "@citeladder/mocks-server/competitors";

export type CompetitorSeedResult = { readonly competitors: number; readonly ads: number; readonly checks: number };

export function clientScopedId(clientId: string, id: string): string {
  const hex = createHash("sha256").update(`${clientId}:${id}`).digest("hex");
  const variant = ((Number.parseInt(hex.charAt(16), 16) % 4) + 8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export async function seedDemoCompetitors(
  deps: { readonly db: Database; readonly assets: AssetStore },
  input: { readonly clientId: string; readonly data: DemoCompetitorData },
): Promise<CompetitorSeedResult> {
  const { db, assets } = deps;
  const { clientId, data } = input;
  const competitors = await upsertCompetitors(db, {
    clientId,
    rows: data.competitors.map((competitor) => ({
      name: competitor.name,
      fbPageId: competitor.fbPageId,
      igHandle: competitor.igHandle,
      website: competitor.website,
      source: competitor.source,
    })),
  });
  const idsByName = await competitorIdsByName(db, clientId);
  const competitorIds = new Map(data.competitors.map((competitor) => [competitor.id, idsByName.get(competitor.name)]));
  const keyed = data.ads.map((ad) => {
    const id = clientScopedId(clientId, ad.id);
    const competitorId = competitorIds.get(ad.competitorId);
    if (competitorId === undefined) throw new Error(`demo competitor ${ad.competitorId} was not saved`);
    return { ad, id, competitorId, key: competitorAssetKey({ clientId, adId: id, contentType: "image/png" }) };
  });
  await Promise.all(
    keyed.map(({ ad, key }) => assets.put(key, { body: solidPng(ad.color), contentType: "image/png" })),
  );
  const saved = await insertCompetitorAds(db, {
    clientId,
    ads: keyed.map(({ ad, id, competitorId, key }) => ({
      id,
      competitorId,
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
      id: clientScopedId(clientId, check.id),
      competitorAdId: clientScopedId(clientId, check.adId),
      checkedAt: new Date(check.checkedAt),
      status: check.status,
      source: "manual" as const,
      checkedBy: SYSTEM_ACTOR,
    })),
  });
  return { competitors, ads: saved.ads, checks: saved.checks };
}
