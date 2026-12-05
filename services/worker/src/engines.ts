import { collect } from "@citeladder/adapters/kit";
import type { MessagingCampaign, MessagingDay, MessagingRecord, SegmentReach } from "@citeladder/adapters/messaging";
import type { FlowStepDay } from "@citeladder/adapters/n8n";
import { AD_PLATFORMS, LIMITS, type MessagingChannel, type Platform } from "@citeladder/core";
import type { CleanTables, Database } from "@citeladder/db";
import { eq, sql } from "drizzle-orm";
import { RAW_BATCH } from "@citeladder/ingest";
import type { FlowListed } from "./crm-social.ts";
import { excludedSet } from "./refresh/values.ts";

export type EngineFixture = {
  readonly campaigns: readonly {
    readonly platform: Platform;
    readonly campaignId: string;
    readonly name: string;
    readonly status: string;
    readonly utmCampaign: string | null;
    readonly couponCode: string | null;
    readonly audience: string | null;
    readonly scheduledAt: string | null;
  }[];
  readonly segments: readonly {
    readonly segmentId: string;
    readonly name: string;
    readonly size: number;
    readonly emailReachable: number;
    readonly waReachable: number;
    readonly adAudienceRef: string | null;
    readonly flows: readonly string[];
  }[];
  readonly messaging: readonly (Omit<MessagingDay, "kind" | "opened"> & {
    readonly opened: number;
    readonly orders: number;
    readonly revenuePaise: number;
    readonly costPaise: number;
  })[];
  readonly socialPosts: readonly {
    readonly postId: string;
    readonly channel: "instagram";
    readonly title: string;
    readonly campaignRef: string | null;
    readonly scheduledAt: string;
    readonly publishedAt: string | null;
    readonly reach: number | null;
    readonly clicks: number | null;
  }[];
  readonly flows: readonly (FlowStepDay | FlowListed)[];
};
export type EngineFixtureSource = (clientId: string) => EngineFixture | null;

export type MessagingSource = {
  readonly channel: MessagingChannel;
  readonly pull: (since: Date) => AsyncIterable<MessagingRecord>;
};
export type MessagingSources = (client: {
  readonly clientId: string;
  readonly timeZone: string;
}) => readonly MessagingSource[];

export type EnginePullResult =
  | {
      readonly kind: "loaded";
      readonly campaigns: number;
      readonly segments: number;
      readonly messagingDays: number;
      readonly socialPosts: number;
    }
  | {
      readonly kind: "pulled";
      readonly sources: string;
      readonly campaigns: number;
      readonly messagingDays: number;
      readonly segmentsReached: number;
    }
  | { readonly kind: "skipped"; readonly reason: string };

const AD_PLATFORM_SET = new Set<Platform>(AD_PLATFORMS);

function withinBytes(text: string | null): string | null {
  return text !== null && Buffer.byteLength(text) <= LIMITS.externalTextBytes ? text : null;
}

function chunks<T>(rows: readonly T[]): T[][] {
  return Array.from({ length: Math.ceil(rows.length / RAW_BATCH) }, (_, index) =>
    rows.slice(index * RAW_BATCH, (index + 1) * RAW_BATCH),
  );
}

export async function pullEngineFixtures(
  db: Database,
  tables: CleanTables,
  fixture: EngineFixture,
): Promise<EnginePullResult> {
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
            audience: campaign.audience,
            scheduledAt: campaign.scheduledAt === null ? null : new Date(campaign.scheduledAt),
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
                publishedAt: post.publishedAt === null ? null : new Date(post.publishedAt),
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

type Pulled = {
  readonly campaigns: Map<string, MessagingCampaign>;
  readonly days: Map<string, MessagingDay>;
  readonly reach: Map<string, SegmentReach>;
};

function addReach(reach: Map<string, SegmentReach>, record: SegmentReach): void {
  const key = `${record.channel}\u0000${record.segmentId}`;
  const reachable = (reach.get(key)?.reachable ?? 0) + record.reachable;
  reach.set(key, { ...record, reachable });
}

async function drain(sources: readonly MessagingSource[], since: Date): Promise<Pulled> {
  const pulled: Pulled = { campaigns: new Map(), days: new Map(), reach: new Map() };
  const batches = await Promise.all(sources.map((source) => collect(source.pull(since))));
  for (const records of batches) {
    for (const record of records) {
      switch (record.kind) {
        case "campaign":
          pulled.campaigns.set(`${record.channel}\u0000${record.campaignId}`, record);
          break;
        case "day":
          pulled.days.set(`${record.channel}\u0000${record.campaignRef}\u0000${record.date}`, record);
          break;
        case "segment_reach":
          addReach(pulled.reach, record);
          break;
        default: {
          const unreachable: never = record;
          return unreachable;
        }
      }
    }
  }
  return pulled;
}

function reachUpdate(reach: SegmentReach): { emailReachable: number } | { waReachable: number } {
  switch (reach.channel) {
    case "email":
      return { emailReachable: reach.reachable };
    case "whatsapp":
      return { waReachable: reach.reachable };
    default: {
      const unreachable: never = reach.channel;
      return unreachable;
    }
  }
}

const PLATFORM_OF: Readonly<Record<MessagingChannel, Platform>> = { email: "email", whatsapp: "whatsapp" };

function writeMessaging(db: Database, tables: CleanTables, pulled: Pulled): Promise<number> {
  return db.transaction(async (tx) => {
    await chunks([...pulled.campaigns.values()]).reduce<Promise<unknown>>(
      (previous, batch) =>
        previous.then(() =>
          tx
            .insert(tables.campaigns)
            .values(
              batch.map((campaign) => ({
                platform: PLATFORM_OF[campaign.channel],
                campaignId: campaign.campaignId,
                name: campaign.name,
                status: campaign.status,
                scheduledAt: campaign.scheduledAt === null ? null : new Date(campaign.scheduledAt),
                audience: withinBytes(campaign.audience),
              })),
            )
            .onConflictDoUpdate({
              target: [tables.campaigns.platform, tables.campaigns.campaignId],
              set: {
                name: sql.raw(`excluded."name"`),
                status: sql.raw(`excluded."status"`),
                scheduledAt: sql.raw(`excluded."scheduled_at"`),
                audience: sql.raw(`excluded."audience"`),
              },
            }),
        ),
      Promise.resolve(),
    );
    await chunks([...pulled.days.values()]).reduce<Promise<unknown>>(
      (previous, batch) =>
        previous.then(() =>
          tx
            .insert(tables.messagingDaily)
            .values(
              batch.map((day) => ({
                channel: day.channel,
                campaignRef: day.campaignRef,
                date: day.date,
                sent: day.sent,
                delivered: day.delivered,
                opened: day.opened,
                clicked: day.clicked,
              })),
            )
            .onConflictDoUpdate({
              target: [tables.messagingDaily.channel, tables.messagingDaily.campaignRef, tables.messagingDaily.date],
              set: Object.fromEntries(
                (["sent", "delivered", "opened", "clicked"] as const).map((key) => [
                  key,
                  sql.raw(`excluded."${tables.messagingDaily[key].name}"`),
                ]),
              ),
            }),
        ),
      Promise.resolve(),
    );
    const updated = await Promise.all(
      [...pulled.reach.values()].map((reach) =>
        tx
          .update(tables.segments)
          .set(reachUpdate(reach))
          .where(eq(tables.segments.segmentId, reach.segmentId))
          .returning({ segmentId: tables.segments.segmentId }),
      ),
    );
    return updated.filter((rows) => rows.length > 0).length;
  });
}

export async function pullMessaging(
  db: Database,
  tables: CleanTables,
  input: { readonly sources: readonly MessagingSource[]; readonly since: Date },
): Promise<EnginePullResult> {
  if (input.sources.length === 0)
    return { kind: "skipped", reason: "no messaging engine is configured for this client" };
  const pulled = await drain(input.sources, input.since);
  const segmentsReached = await writeMessaging(db, tables, pulled);
  return {
    kind: "pulled",
    sources: input.sources.map((source) => source.channel).join(","),
    campaigns: pulled.campaigns.size,
    messagingDays: pulled.days.size,
    segmentsReached,
  };
}
