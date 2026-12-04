import { AD_PLATFORMS, type Platform } from "@citeladder/core";
import type { CleanTables, Database } from "@citeladder/db";
import type { DemoData } from "@citeladder/mocks-server/airbyte";
import { RAW_BATCH } from "@citeladder/ingest";
import { excludedSet } from "./refresh/values.ts";

export type EngineFixture = Pick<DemoData, "campaigns" | "segments" | "messaging" | "socialPosts">;
export type EngineFixtureSource = (clientId: string) => EngineFixture | null;

export type EnginePullResult =
  | {
      readonly kind: "loaded";
      readonly campaigns: number;
      readonly segments: number;
      readonly messagingDays: number;
      readonly socialPosts: number;
    }
  | { readonly kind: "skipped"; readonly reason: string };

const AD_PLATFORM_SET = new Set<Platform>(AD_PLATFORMS);

function chunks<T>(rows: readonly T[]): T[][] {
  return Array.from({ length: Math.ceil(rows.length / RAW_BATCH) }, (_, index) =>
    rows.slice(index * RAW_BATCH, (index + 1) * RAW_BATCH),
  );
}

export async function pullEngineFixtures(
  db: Database,
  tables: CleanTables,
  fixture: EngineFixture | null,
): Promise<EnginePullResult> {
  if (fixture === null) return { kind: "skipped", reason: "engine adapters are not connected yet" };
  const campaigns = fixture.campaigns.filter((campaign) => !AD_PLATFORM_SET.has(campaign.platform));
  await db.transaction(async (tx) => {
    if (campaigns.length > 0) {
      await tx
        .insert(tables.campaigns)
        .values(
          campaigns.map((campaign) => ({
            platform: campaign.platform,
            campaignId: campaign.campaignId,
            name: campaign.name,
            status: campaign.status,
            utmCampaign: campaign.utmCampaign,
            couponCode: campaign.couponCode,
          })),
        )
        .onConflictDoUpdate({
          target: [tables.campaigns.platform, tables.campaigns.campaignId],
          set: excludedSet(tables.campaigns, ["platform", "campaignId", "objective", "dailyBudgetPaise"]),
        });
    }
    if (fixture.segments.length > 0) {
      await tx
        .insert(tables.segments)
        .values(fixture.segments.map((segment) => ({ ...segment, flows: [...segment.flows] })))
        .onConflictDoUpdate({
          target: tables.segments.segmentId,
          set: excludedSet(tables.segments, ["segmentId", "rule"]),
        });
    }
    await chunks(fixture.messaging).reduce<Promise<unknown>>(
      (previous, batch) =>
        previous.then(() =>
          tx
            .insert(tables.messagingDaily)
            .values(batch)
            .onConflictDoUpdate({
              target: [tables.messagingDaily.channel, tables.messagingDaily.campaignRef, tables.messagingDaily.date],
              set: excludedSet(tables.messagingDaily, ["channel", "campaignRef", "date"]),
            }),
        ),
      Promise.resolve(),
    );
    await chunks(fixture.socialPosts).reduce<Promise<unknown>>(
      (previous, batch) =>
        previous.then(() =>
          tx
            .insert(tables.socialPosts)
            .values(
              batch.map((post) => ({
                ...post,
                scheduledAt: new Date(post.scheduledAt),
                publishedAt: new Date(post.publishedAt),
              })),
            )
            .onConflictDoUpdate({
              target: tables.socialPosts.postId,
              set: excludedSet(tables.socialPosts, ["postId"]),
            }),
        ),
      Promise.resolve(),
    );
  });
  return {
    kind: "loaded",
    campaigns: campaigns.length,
    segments: fixture.segments.length,
    messagingDays: fixture.messaging.length,
    socialPosts: fixture.socialPosts.length,
  };
}
