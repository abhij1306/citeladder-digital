import {
  LIMITS,
  UNTAGGED,
  type CompetitorAdSourceKind,
  type CompetitorAdStatus,
  type CompetitorProfile,
  type ManualCapture,
  type PulledCompetitorAd,
} from "@citeladder/core";
import { and, asc, eq, sql } from "drizzle-orm";
import type { Database } from "./connection.ts";
import { pgErrorCode, UNIQUE_VIOLATION } from "./errors.ts";
import { competitorAdChecks, competitorAds, competitors } from "./schema.ts";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

export type CompetitorRow = Omit<typeof competitors.$inferInsert, "clientId" | "createdAt">;
export type CompetitorAdRow = Omit<typeof competitorAds.$inferInsert, "clientId" | "createdAt">;
export type CompetitorAdCheckRow = Omit<typeof competitorAdChecks.$inferInsert, "clientId">;

export type CheckedBy =
  | { readonly source: "manual"; readonly userId: string }
  | { readonly source: Exclude<CompetitorAdSourceKind, "manual"> };

export class CompetitorNotFoundError extends Error {
  constructor(id: string) {
    super(`competitor ${id} not found for this client`);
    this.name = "CompetitorNotFoundError";
  }
}

export class CompetitorAdDateError extends Error {
  constructor(startDate: string) {
    super(`start date ${startDate} is after the capture day`);
    this.name = "CompetitorAdDateError";
  }
}

export class CompetitorAdExistsError extends Error {
  constructor(adUrl: string) {
    super(`${adUrl} is already captured for this client`);
    this.name = "CompetitorAdExistsError";
  }
}

function checker(by: CheckedBy): Pick<CompetitorAdCheckRow, "source" | "checkedBy"> {
  return by.source === "manual" ? { source: "manual", checkedBy: by.userId } : { source: by.source, checkedBy: null };
}

function localDay(clientId: string, at: Date) {
  return sql`(select (${at.toISOString()}::timestamptz at time zone "timezone")::date from "core"."clients" where "id" = ${clientId})`;
}

export async function upsertCompetitors(
  db: Database,
  input: { readonly clientId: string; readonly rows: readonly CompetitorRow[] },
): Promise<number> {
  if (input.rows.length === 0) return 0;
  const saved = await db
    .insert(competitors)
    .values(input.rows.map((row) => ({ ...row, clientId: input.clientId })))
    .onConflictDoUpdate({
      target: [competitors.clientId, competitors.name],
      set: {
        fbPageId: sql`excluded."fb_page_id"`,
        igHandle: sql`excluded."ig_handle"`,
        website: sql`excluded."website"`,
      },
    })
    .returning({ id: competitors.id });
  return saved.length;
}

export async function addCompetitor(
  db: Database,
  input: { readonly clientId: string; readonly profile: CompetitorProfile },
): Promise<string | null> {
  const [row] = await db
    .insert(competitors)
    .values({ ...input.profile, clientId: input.clientId, source: "manual" })
    .onConflictDoNothing({ target: [competitors.clientId, competitors.name] })
    .returning({ id: competitors.id });
  return row?.id ?? null;
}

export async function updateCompetitor(
  db: Database,
  input: { readonly clientId: string; readonly competitorId: string; readonly profile: CompetitorProfile },
): Promise<"saved" | "not_found" | "name_taken"> {
  const { clientId, competitorId, profile } = input;
  try {
    const saved = await db
      .update(competitors)
      .set(profile)
      .where(and(eq(competitors.clientId, clientId), eq(competitors.id, competitorId)))
      .returning({ id: competitors.id });
    return saved.length > 0 ? "saved" : "not_found";
  } catch (error) {
    if (pgErrorCode(error) === UNIQUE_VIOLATION) return "name_taken";
    throw error;
  }
}

export function insertCompetitorAds(
  db: Database,
  input: {
    readonly clientId: string;
    readonly ads: readonly CompetitorAdRow[];
    readonly checks: readonly CompetitorAdCheckRow[];
  },
): Promise<{ readonly ads: number; readonly checks: number }> {
  return db.transaction(async (tx) => {
    const ads =
      input.ads.length === 0
        ? []
        : await tx
            .insert(competitorAds)
            .values(input.ads.map((row) => ({ ...row, clientId: input.clientId })))
            .onConflictDoNothing()
            .returning({ id: competitorAds.id });
    const inserted = new Set(ads.map((ad) => ad.id));
    const newChecks = input.checks.filter((check) => inserted.has(check.competitorAdId));
    const checks =
      newChecks.length === 0
        ? []
        : await tx
            .insert(competitorAdChecks)
            .values(newChecks.map((row) => ({ ...row, clientId: input.clientId })))
            .onConflictDoNothing({ target: competitorAdChecks.id })
            .returning({ id: competitorAdChecks.id });
    return { ads: ads.length, checks: checks.length };
  });
}

async function addCheck(
  tx: Tx,
  input: {
    readonly clientId: string;
    readonly adId: string;
    readonly status: CompetitorAdStatus;
    readonly at: Date;
    readonly by: CheckedBy;
  },
): Promise<void> {
  await tx.insert(competitorAdChecks).values({
    clientId: input.clientId,
    competitorAdId: input.adId,
    checkedAt: input.at,
    status: input.status,
    ...checker(input.by),
  });
  await tx
    .update(competitorAds)
    .set({
      status: sql`case when exists (select 1 from "core"."competitor_ad_checks" where "competitor_ad_id" = ${input.adId} and "checked_at" > ${input.at.toISOString()}::timestamptz) then ${competitorAds.status} else ${input.status} end`,
      ...(input.status === "running"
        ? { lastSeenActive: sql`greatest(${competitorAds.lastSeenActive}, ${localDay(input.clientId, input.at)})` }
        : {}),
    })
    .where(and(eq(competitorAds.clientId, input.clientId), eq(competitorAds.id, input.adId)));
}

export function captureCompetitorAd(
  db: Database,
  input: {
    readonly id?: string;
    readonly clientId: string;
    readonly capture: ManualCapture;
    readonly assetRef: string | null;
    readonly userId: string;
    readonly at: Date;
  },
): Promise<string> {
  return db.transaction(async (tx) => {
    const [owner] = await tx
      .select({ today: sql<string>`${localDay(input.clientId, input.at)}::text` })
      .from(competitors)
      .where(and(eq(competitors.clientId, input.clientId), eq(competitors.id, input.capture.competitorId)));
    if (owner === undefined) throw new CompetitorNotFoundError(input.capture.competitorId);
    if (input.capture.startDate > owner.today) throw new CompetitorAdDateError(input.capture.startDate);
    const [ad] = await tx
      .insert(competitorAds)
      .values({
        ...(input.id === undefined ? {} : { id: input.id }),
        clientId: input.clientId,
        competitorId: input.capture.competitorId,
        source: "manual",
        externalRef: input.capture.adUrl,
        platform: input.capture.platform,
        format: input.capture.format,
        firstSeen: localDay(input.clientId, input.at),
        startDate: input.capture.startDate,
        copyText: input.capture.copyText,
        assetRef: input.assetRef,
        landingUrl: input.capture.landingUrl,
        tags: UNTAGGED,
        capturedBy: input.userId,
      })
      .onConflictDoNothing({
        target: [competitorAds.clientId, competitorAds.source, competitorAds.externalRef],
        where: sql`"external_ref" is not null`,
      })
      .returning({ id: competitorAds.id });
    if (ad === undefined) throw new CompetitorAdExistsError(input.capture.adUrl);
    await addCheck(tx, {
      clientId: input.clientId,
      adId: ad.id,
      status: "running",
      at: input.at,
      by: { source: "manual", userId: input.userId },
    });
    return ad.id;
  });
}

export async function recordCompetitorAdCheck(
  db: Database,
  input: {
    readonly clientId: string;
    readonly adId: string;
    readonly status: CompetitorAdStatus;
    readonly at: Date;
    readonly by: CheckedBy;
  },
): Promise<void> {
  await db.transaction((tx) => addCheck(tx, input));
}

export function savePulledCompetitorAds(
  db: Database,
  input: {
    readonly clientId: string;
    readonly competitorId: string;
    readonly source: Exclude<CompetitorAdSourceKind, "manual">;
    readonly ads: readonly PulledCompetitorAd[];
    readonly at: Date;
  },
): Promise<number> {
  const unique = [...new Map(input.ads.map((ad) => [ad.externalRef, ad])).values()];
  if (unique.length === 0) return Promise.resolve(0);
  return db.transaction(async (tx) => {
    const saved = await tx
      .insert(competitorAds)
      .values(
        unique.map((ad) => ({
          clientId: input.clientId,
          competitorId: input.competitorId,
          source: input.source,
          externalRef: ad.externalRef,
          platform: ad.platform,
          firstSeen: localDay(input.clientId, input.at),
          startDate: ad.startDate,
          lastSeenActive: ad.lastSeenActive,
          status: ad.status,
          copyText: ad.copyText,
          tags: UNTAGGED,
          capturedBy: input.source,
        })),
      )
      .onConflictDoUpdate({
        target: [competitorAds.clientId, competitorAds.source, competitorAds.externalRef],
        targetWhere: sql`"external_ref" is not null`,
        set: {
          status: sql`case when exists (select 1 from "core"."competitor_ad_checks" k where k."competitor_ad_id" = "competitor_ads"."id" and k."checked_at" > ${input.at.toISOString()}::timestamptz) then "competitor_ads"."status" else excluded."status" end`,
          lastSeenActive: sql`greatest(${competitorAds.lastSeenActive}, excluded."last_seen_active")`,
          copyText: sql`excluded."copy_text"`,
        },
      })
      .returning({ id: competitorAds.id, status: competitorAds.status });
    await tx.insert(competitorAdChecks).values(
      saved.map((ad) => ({
        clientId: input.clientId,
        competitorAdId: ad.id,
        checkedAt: input.at,
        status: ad.status,
        source: input.source,
        checkedBy: null,
      })),
    );
    return saved.length;
  });
}

export type CompetitorPullRef = { readonly id: string; readonly name: string; readonly fbPageId: string | null };

export function competitorPullRefs(db: Database, clientId: string): Promise<CompetitorPullRef[]> {
  return db
    .select({ id: competitors.id, name: competitors.name, fbPageId: competitors.fbPageId })
    .from(competitors)
    .where(eq(competitors.clientId, clientId))
    .orderBy(sql`${competitors.fbPageId} is null`, asc(competitors.name))
    .limit(LIMITS.competitorPullRows);
}

export async function competitorIdsByName(db: Database, clientId: string): Promise<ReadonlyMap<string, string>> {
  const rows = await db
    .select({ id: competitors.id, name: competitors.name })
    .from(competitors)
    .where(eq(competitors.clientId, clientId));
  return new Map(rows.map((row) => [row.name, row.id]));
}

export async function competitorAdAssetRef(
  db: Database,
  input: { readonly clientId: string; readonly adId: string },
): Promise<string | null> {
  const [row] = await db
    .select({ assetRef: competitorAds.assetRef })
    .from(competitorAds)
    .where(and(eq(competitorAds.clientId, input.clientId), eq(competitorAds.id, input.adId)));
  return row?.assetRef ?? null;
}
