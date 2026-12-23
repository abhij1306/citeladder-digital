import {
  COMPETITOR_AD_FORMATS,
  COMPETITOR_AD_PLATFORMS,
  COMPETITOR_AD_SOURCES,
  COMPETITOR_AD_STATUSES,
  assetContentType,
  competitorAdTagsSchema,
  LIMITS,
  localDateSchema,
  OPEN_ACTION_STATUSES,
  UNTAGGED,
  type CompetitorAdSourceKind,
  type CompetitorAdTags,
  type Thresholds,
} from "@citeladder/core";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "./connection.ts";
import { cleanObject } from "./insights.ts";
import { storedThresholds } from "./products.ts";
import { actions, competitorAds, competitors } from "./schema.ts";

function assetKind(key: string): "image" | "video" {
  return assetContentType(key)?.startsWith("video/") === true ? "video" : "image";
}

function adUrlOf(ad: { readonly source: CompetitorAdSourceKind; readonly external_ref: string | null }): string | null {
  return ad.source === "manual" || ad.external_ref === null
    ? ad.external_ref
    : `https://www.facebook.com/ads/library/?id=${ad.external_ref}`;
}

const checkSchema = z.object({ at: z.coerce.date(), status: z.enum(COMPETITOR_AD_STATUSES) });

const adSchema = z
  .object({
    id: z.string(),
    competitor_id: z.string(),
    competitor: z.string(),
    platform: z.enum(COMPETITOR_AD_PLATFORMS),
    format: z.enum(COMPETITOR_AD_FORMATS).nullable(),
    status: z.enum(COMPETITOR_AD_STATUSES),
    start_date: localDateSchema.nullable(),
    first_seen: localDateSchema,
    last_seen_active: localDateSchema.nullable(),
    copy_text: z.string().nullable(),
    landing_url: z.string().nullable(),
    source: z.enum(COMPETITOR_AD_SOURCES),
    external_ref: z.string().nullable(),
    asset_ref: z.string().nullable(),
    tags: competitorAdTagsSchema,
    tagging_done: z.boolean(),
    checks: z.array(checkSchema),
  })
  .transform((row) => ({
    id: row.id,
    competitorId: row.competitor_id,
    competitor: row.competitor,
    platform: row.platform,
    format: row.format,
    status: row.status,
    startDate: row.start_date,
    firstSeen: row.first_seen,
    lastSeenActive: row.last_seen_active,
    copyText: row.copy_text,
    landingUrl: row.landing_url,
    adUrl: adUrlOf(row),
    asset: row.asset_ref === null ? null : assetKind(row.asset_ref),
    tags: row.tags,
    taggingDone: row.tagging_done,
    checks: row.checks,
  }));
export type CompetitorAdCard = z.output<typeof adSchema>;

const briefSchema = z.object({ id: z.string(), title: z.string(), finding: z.string() });
export type CompetitorBriefAction = z.infer<typeof briefSchema>;

export type CompetitorDetails = {
  readonly id: string;
  readonly name: string;
  readonly fbPageId: string | null;
  readonly igHandle: string | null;
  readonly website: string | null;
};

export type CompetitorAdsBoard = {
  readonly asOf: string;
  readonly competitors: readonly CompetitorDetails[];
  readonly ads: readonly CompetitorAdCard[];
  readonly thresholds: Thresholds;
  readonly briefs: readonly CompetitorBriefAction[];
};

const asOfSchema = z.object({ as_of: localDateSchema });

export async function competitorBriefs(db: Database, clientId: string): Promise<readonly CompetitorBriefAction[]> {
  const rows = await db
    .select({ id: actions.id, title: actions.title, finding: actions.finding })
    .from(actions)
    .where(
      and(
        eq(actions.clientId, clientId),
        eq(actions.checkKey, "competitor_ads"),
        inArray(actions.status, OPEN_ACTION_STATUSES),
        sql`${actions.proposal}->>'type' = 'creative_brief'`,
      ),
    )
    .orderBy(sql`${actions.createdAt} desc`)
    .limit(LIMITS.competitorBriefsShown);
  return rows.map((row) => briefSchema.parse(row));
}

export async function competitorAdsBoard(
  db: Database,
  scope: { readonly clientId: string; readonly today: string },
): Promise<CompetitorAdsBoard> {
  const { clientId, today } = scope;
  const [asOf, owners, ads, thresholds, briefs] = await Promise.all([
    db.execute(sql`
      select least(${today}::date, coalesce((select max(date) + 1 from ${cleanObject(clientId, "ad_daily")} where platform in ('meta', 'google')), ${today}::date))::text as as_of`),
    db
      .select({
        id: competitors.id,
        name: competitors.name,
        fbPageId: competitors.fbPageId,
        igHandle: competitors.igHandle,
        website: competitors.website,
      })
      .from(competitors)
      .where(eq(competitors.clientId, clientId))
      .orderBy(competitors.name),
    db.execute(sql`
      select a.id, a.competitor_id, c.name as competitor, a.platform, a.format, a.status,
        a.start_date::text, a.first_seen::text, a.last_seen_active::text, a.copy_text, a.landing_url,
        a.source, a.external_ref, a.asset_ref, a.tags,
        (a.tagged_at is not null or a.tags <> ${JSON.stringify(UNTAGGED)}::jsonb) as tagging_done,
        coalesce((
          select json_agg(json_build_object('at', k.checked_at, 'status', k.status) order by k.checked_at desc)
          from (select checked_at, status from core.competitor_ad_checks k
                where k.client_id = a.client_id and k.competitor_ad_id = a.id
                order by checked_at desc limit ${LIMITS.competitorAdChecksShown}) k
        ), '[]') as checks
      from ${competitorAds} a
      join ${competitors} c on c.client_id = a.client_id and c.id = a.competitor_id
      where a.client_id = ${clientId}
      order by array_position(array['running', 'unknown', 'stopped'], a.status), a.start_date desc nulls last, a.id
      limit ${LIMITS.competitorAdsShown}`),
    storedThresholds(db, { clientId, checkKey: "competitor_ads" }),
    competitorBriefs(db, clientId),
  ]);
  return {
    asOf: asOfSchema.parse(asOf[0]).as_of,
    competitors: owners,
    ads: ads.map((row) => adSchema.parse(row)),
    thresholds,
    briefs,
  };
}

const taggingSchema = z.object({ copy_text: z.string().nullable(), format: z.string().nullable() });

export async function competitorAdForTagging(
  db: Database,
  input: { readonly clientId: string; readonly adId: string },
): Promise<{ readonly copyText: string | null; readonly format: string | null } | null> {
  const [row] = await db.execute(sql`
    select copy_text, format from ${competitorAds}
    where client_id = ${input.clientId} and id = ${input.adId} and tagged_at is null and tags = ${JSON.stringify(UNTAGGED)}::jsonb`);
  if (row === undefined) return null;
  const parsed = taggingSchema.parse(row);
  return { copyText: parsed.copy_text, format: parsed.format };
}

export async function saveCompetitorAdTags(
  db: Database,
  input: { readonly clientId: string; readonly adId: string; readonly tags: CompetitorAdTags },
): Promise<boolean> {
  const saved = await db
    .update(competitorAds)
    .set({ tags: competitorAdTagsSchema.parse(input.tags), taggedAt: sql`now()` })
    .where(and(eq(competitorAds.clientId, input.clientId), eq(competitorAds.id, input.adId)))
    .returning({ id: competitorAds.id });
  return saved.length > 0;
}

const idSchema = z.object({ id: z.string() });

export async function untaggedCompetitorAds(db: Database, clientId: string): Promise<readonly string[]> {
  const rows = await db.execute(sql`
    select id::text from ${competitorAds}
    where client_id = ${clientId} and copy_text is not null and tagged_at is null and tags = ${JSON.stringify(UNTAGGED)}::jsonb
    order by created_at limit ${LIMITS.competitorAdsTaggedPerRun}`);
  return rows.map((row) => idSchema.parse(row).id);
}
