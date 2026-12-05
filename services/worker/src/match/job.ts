import { PLATFORMS } from "@citeladder/core";
import type { CleanTables, Database } from "@citeladder/db";
import { and, eq, gt, gte, inArray, isNull, notInArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { RAW_BATCH } from "@citeladder/ingest";
import { excludedSet } from "../refresh/values.ts";
import { EXCLUDED_STATUSES, indexCampaigns, matchOrder, type CampaignIndex } from "./rules.ts";

export type MatchCounts = { readonly scanned: number; readonly attributed: number; readonly excluded: number };

const campaignSchema = z.object({
  platform: z.enum(PLATFORMS),
  campaignId: z.string(),
  utmCampaign: z.string().nullable(),
  couponCode: z.string().nullable(),
});

async function loadIndex(db: Database, tables: CleanTables): Promise<CampaignIndex> {
  const rows = await db
    .select({
      platform: tables.campaigns.platform,
      campaignId: tables.campaigns.campaignId,
      utmCampaign: tables.campaigns.utmCampaign,
      couponCode: tables.campaigns.couponCode,
    })
    .from(tables.campaigns)
    .where(inArray(tables.campaigns.platform, [...PLATFORMS]))
    .orderBy(tables.campaigns.platform, tables.campaigns.campaignId);
  return indexCampaigns(rows.map((row) => campaignSchema.parse(row)));
}

const fingerprintSchema = z.object({ fingerprint: z.string().nullable() });

export async function campaignFingerprint(db: Database, tables: CleanTables): Promise<string> {
  const { campaigns } = tables;
  const [row] = await db.execute(sql`
    select md5(string_agg(json_build_array(${campaigns.platform}, ${campaigns.campaignId}, lower(${campaigns.utmCampaign}), upper(${campaigns.couponCode}))::text, ',' order by ${campaigns.platform}, ${campaigns.campaignId})) as fingerprint
    from ${campaigns}
    where ${inArray(campaigns.platform, [...PLATFORMS])}
  `);
  return fingerprintSchema.parse(row).fingerprint ?? "";
}

export async function matchOrders(
  db: Database,
  tables: CleanTables,
  window: { readonly lookbackDays: number; readonly now: Date; readonly all: boolean },
): Promise<MatchCounts> {
  const index = await loadIndex(db, tables);
  const since = new Date(window.now.getTime() - window.lookbackDays * 86_400_000);
  const { orders, orderAttribution } = tables;
  const due = window.all
    ? undefined
    : or(
        gte(orders.createdAt, since),
        and(
          isNull(orders.cancelledAt),
          notInArray(orders.financialStatus, [...EXCLUDED_STATUSES]),
          sql`not exists (select 1 from ${orderAttribution} a where a.order_id = ${orders.orderId})`,
        ),
      );

  const step = async (after: string, totals: MatchCounts): Promise<MatchCounts> => {
    const batch = await db
      .select()
      .from(orders)
      .where(and(gt(orders.orderId, after), eq(orders.channel, "shopify"), due))
      .orderBy(orders.orderId)
      .limit(RAW_BATCH);
    const last = batch.at(-1);
    if (last === undefined) return totals;
    const outcomes = batch.map((order) => ({
      orderId: order.orderId,
      outcome: matchOrder(
        {
          discountCodes: order.discountCodes,
          utmSource: order.utmSource,
          utmMedium: order.utmMedium,
          utmCampaign: order.utmCampaign,
          referrerDomain: order.referrerDomain,
          financialStatus: order.financialStatus,
          cancelled: order.cancelledAt !== null,
        },
        index,
      ),
    }));
    const attributed = outcomes.flatMap(({ orderId, outcome }) =>
      outcome.kind === "attributed" ? [{ orderId, ...outcome.attribution }] : [],
    );
    const excluded = outcomes.flatMap(({ orderId, outcome }) => (outcome.kind === "excluded" ? [orderId] : []));
    await db.transaction(async (tx) => {
      if (excluded.length > 0) await tx.delete(orderAttribution).where(inArray(orderAttribution.orderId, excluded));
      if (attributed.length > 0) {
        await tx
          .insert(orderAttribution)
          .values(attributed)
          .onConflictDoUpdate({ target: orderAttribution.orderId, set: excludedSet(orderAttribution, ["orderId"]) });
      }
    });
    const next = {
      scanned: totals.scanned + batch.length,
      attributed: totals.attributed + attributed.length,
      excluded: totals.excluded + excluded.length,
    };
    return batch.length < RAW_BATCH ? next : step(last.orderId, next);
  };
  return step("", { scanned: 0, attributed: 0, excluded: 0 });
}
