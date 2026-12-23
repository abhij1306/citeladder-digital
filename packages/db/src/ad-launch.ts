import {
  LIMITS,
  preScoreSchema,
  type AdAssetKind,
  type BusinessModel,
  type CheckKey,
  type Proposal,
} from "@citeladder/core";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Database } from "./connection.ts";
import type { Actor, DraftScope } from "./ad-drafts.ts";
import { creatorRightsProblem } from "./creator-ads.ts";
import { actionEvents, actions, adAssets, adDraftItems, adDrafts, auditLog, clients } from "./schema.ts";

export const LAUNCH_FALLBACK_CHECK: CheckKey = "creative_fatigue";

export type SubmitResult =
  | { readonly kind: "submitted"; readonly actionId: string }
  | { readonly kind: "not_found" }
  | { readonly kind: "empty" }
  | { readonly kind: "ad_set_full" }
  | { readonly kind: "unlaunchable" }
  | { readonly kind: "no_rights"; readonly reason: string };

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

function ownDraft(scope: DraftScope) {
  return and(eq(adDrafts.clientId, scope.clientId), eq(adDrafts.id, scope.draftId));
}

async function briefCheck(tx: Tx, input: { readonly clientId: string; readonly briefActionId: string | null }) {
  if (input.briefActionId === null) return LAUNCH_FALLBACK_CHECK;
  const [brief] = await tx
    .select({ checkKey: actions.checkKey })
    .from(actions)
    .where(and(eq(actions.clientId, input.clientId), eq(actions.id, input.briefActionId)));
  return brief?.checkKey ?? LAUNCH_FALLBACK_CHECK;
}

const LAUNCH_RESULT: Readonly<Record<BusinessModel, { readonly metric: string; readonly query_id: string }>> = {
  ecommerce: { metric: "matched_revenue", query_id: "matched_rev_by_campaign" },
  lead_gen: { metric: "cost_per_lead_paise", query_id: "campaign_cost_per_lead" },
};

async function launchResult(tx: Tx, clientId: string) {
  const [client] = await tx
    .select({ businessModel: clients.businessModel })
    .from(clients)
    .where(eq(clients.id, clientId));
  if (client === undefined) throw new Error(`client ${clientId} not found`);
  return LAUNCH_RESULT[client.businessModel];
}

function adsWord(count: number): string {
  return count === 1 ? "1 assembled ad" : `${count} assembled ads`;
}

function launchTitle({ count, adSets }: { readonly count: number; readonly adSets: number }): string {
  if (count === 1) return "Launch 1 ad on Meta";
  return adSets === 1 ? `Launch ${count} ads on Meta` : `Launch ${count} ads in ${adSets} ad sets on Meta`;
}

type AdSetLaunch = Extract<Proposal, { type: "launch_ads" }>["ad_sets"][number];
type Placed = {
  readonly id: string;
  readonly campaignRef: string;
  readonly adSetRef: string;
  readonly adSetName: string | null;
};

function byAdSet(items: readonly Placed[]): AdSetLaunch[] {
  const adSets = new Map<string, AdSetLaunch>();
  for (const { id, campaignRef, adSetRef, adSetName } of items) {
    const key = `${campaignRef} ${adSetRef}`;
    const known = adSets.get(key);
    adSets.set(key, {
      campaign: campaignRef,
      ad_set: adSetRef,
      name: known?.name ?? adSetName,
      items: [...(known?.items ?? []), id],
    });
  }
  return [...adSets.values()];
}

function whereTo(adSets: readonly AdSetLaunch[]): string {
  const [only] = adSets;
  return only === undefined || adSets.length > 1 ? `into ${adSets.length} ad sets` : `into ad set ${only.ad_set}`;
}

type ScoreRow = {
  readonly ad: string;
  readonly ad_set: string;
  readonly score: number | null;
  readonly likely: string | null;
  readonly strength: "solid" | "early sign" | "too little data" | "older score";
};

type ScoredItem = {
  readonly headline: string;
  readonly visual: number;
  readonly adSetRef: string;
  readonly adSetName: string | null;
  readonly scoreBasis: unknown;
};

function scoreRow(item: ScoredItem): ScoreRow {
  const basis = preScoreSchema.parse(item.scoreBasis);
  const named = { ad: `${item.headline}, Visual ${item.visual}`, ad_set: item.adSetName ?? item.adSetRef };
  switch (basis.kind) {
    case "graded":
      return {
        ...named,
        score: basis.score,
        likely: `${basis.low} to ${basis.high}`,
        strength: basis.strength === "early" ? "early sign" : basis.strength,
      };
    case "not_enough_history":
      return { ...named, score: null, likely: null, strength: "too little data" };
    case "older_method":
      return { ...named, score: null, likely: null, strength: "older score" };
    default: {
      const unreachable: never = basis;
      return unreachable;
    }
  }
}

function scoresLine(rows: readonly ScoreRow[]): string {
  const scores = rows.flatMap(({ score }) => (score === null ? [] : [score]));
  if (scores.length === 0) return "No ad has a creative score.";
  const thin = rows.length - scores.length;
  const unscored = thin === 0 ? "" : ` ${thin} of ${rows.length} ads have no score.`;
  return `Creative scores run from ${Math.min(...scores)} to ${Math.max(...scores)}, where 50 is this client's usual.${unscored}`;
}

export function submitAdDraft(db: Database, input: DraftScope & { readonly actor: Actor }): Promise<SubmitResult> {
  return db.transaction(async (tx) => {
    const [draft] = await tx
      .select()
      .from(adDrafts)
      .where(and(ownDraft(input), eq(adDrafts.status, "draft")))
      .for("update");
    if (draft === undefined) return { kind: "not_found" };
    const items = await tx
      .select({
        id: adDraftItems.id,
        assetId: adDraftItems.assetId,
        campaignRef: adDraftItems.campaignRef,
        adSetRef: adDraftItems.adSetRef,
        adSetName: adDraftItems.adSetName,
        headline: adDraftItems.headline,
        scoreBasis: adDraftItems.scoreBasis,
        visual: sql<number>`(select count(*)::int from ${adAssets} earlier where earlier.client_id = ${adAssets.clientId}
          and earlier.draft_id = ${adAssets.draftId} and (earlier.created_at, earlier.id) <= (${adAssets.createdAt}, ${adAssets.id}))`,
        launchable: sql<boolean>`(${adAssets.kind} = 'image' or ${adAssets.coverRef} is not null) and ${adAssets.acceptedAt} is not null and ${adAssets.discardedAt} is null`,
      })
      .from(adDraftItems)
      .innerJoin(adAssets, and(eq(adAssets.clientId, adDraftItems.clientId), eq(adAssets.id, adDraftItems.assetId)))
      .where(and(eq(adDraftItems.clientId, input.clientId), eq(adDraftItems.draftId, input.draftId)))
      .orderBy(asc(adDraftItems.createdAt), asc(adDraftItems.id))
      .limit(LIMITS.adDraftItems);
    if (items.length === 0) return { kind: "empty" };
    if (items.some((item) => !item.launchable)) return { kind: "unlaunchable" };
    const reason = await creatorRightsProblem(tx, {
      clientId: input.clientId,
      assetIds: items.map((item) => item.assetId),
    });
    if (reason !== null) return { kind: "no_rights", reason };
    const adSets = byAdSet(items);
    if (adSets.some((adSet) => adSet.items.length > LIMITS.metaAdsPerAdSet)) return { kind: "ad_set_full" };
    const campaigns = [...new Set(adSets.map((adSet) => adSet.campaign))];
    const proposal: Proposal = {
      type: "launch_ads",
      executor: "meta_mcp",
      draft_id: draft.id,
      ad_sets: adSets,
    };
    const scores = items.map(scoreRow);
    const [row] = await tx
      .insert(actions)
      .values({
        clientId: input.clientId,
        checkKey: await briefCheck(tx, { clientId: input.clientId, briefActionId: draft.briefActionId }),
        title: launchTitle({ count: items.length, adSets: adSets.length }),
        priority: "medium",
        estImpactPaiseMonth: null,
        impactKind: "revenue",
        confidence: "medium",
        finding: `${adsWord(items.length)} from an ad draft ${items.length === 1 ? "goes" : "go"} ${whereTo(adSets)}: created paused, read back, then activated.`,
        evidence: [
          {
            source: "meta_ads",
            call: "ad_draft",
            result: {
              draft_id: draft.id,
              ads: items.length,
              ad_sets: adSets.length,
              campaigns: campaigns.length,
              creative_scores: scores,
            },
          },
        ],
        reasoning: [
          "A marketer assembled these ads in the Console and sent them for approval.",
          scoresLine(scores),
          "The launch stops at the first ad Meta refuses and reports which ads went live.",
        ],
        proposal,
        measurement: {
          window_days: LIMITS.adLaunchMeasureDays,
          ...(await launchResult(tx, input.clientId)),
          params: { campaigns },
        },
        fingerprint: `launch_ads:${draft.id}`,
      })
      .returning({ id: actions.id });
    if (row === undefined) throw new Error("launch action insert returned no row");
    await tx.insert(actionEvents).values({
      clientId: input.clientId,
      actionId: row.id,
      type: "created",
      actor: input.actor.id,
      payload: { draft_id: draft.id },
    });
    await tx
      .update(adDrafts)
      .set({ status: "in_review", launchActionId: row.id, updatedAt: sql`now()` })
      .where(ownDraft(input));
    await tx.insert(auditLog).values({
      actor: input.actor.email,
      verb: "ad_draft.submit",
      target: `ad_draft:${input.clientId}:${draft.id}`,
      payload: { action_id: row.id, items: items.length },
    });
    return { kind: "submitted", actionId: row.id };
  });
}

export type LaunchItem = {
  readonly id: string;
  readonly assetId: string;
  readonly assetKind: AdAssetKind;
  readonly storageRef: string;
  readonly coverRef: string | null;
  readonly platformVideoId: string | null;
  readonly fileName: string | null;
  readonly platformAdId: string | null;
  readonly primaryText: string;
  readonly headline: string;
  readonly description: string;
  readonly url: string;
};

export type LaunchBatch =
  | { readonly kind: "ready"; readonly items: readonly LaunchItem[] }
  | { readonly kind: "drifted"; readonly note: string };

export async function launchBatch(
  db: Database,
  input: DraftScope & { readonly actionId: string; readonly itemIds: readonly string[] },
): Promise<LaunchBatch> {
  const [draft] = await db
    .select({ status: adDrafts.status, launchActionId: adDrafts.launchActionId })
    .from(adDrafts)
    .where(ownDraft(input));
  if (draft === undefined) return { kind: "drifted", note: `ad draft ${input.draftId} no longer exists` };
  if (draft.status !== "in_review" || draft.launchActionId !== input.actionId) {
    return {
      kind: "drifted",
      note: `ad draft ${input.draftId} is ${draft.status} and no longer waits for this launch`,
    };
  }
  const rows = await db
    .select({
      id: adDraftItems.id,
      assetId: adAssets.id,
      assetKind: adAssets.kind,
      storageRef: adAssets.storageRef,
      coverRef: adAssets.coverRef,
      platformVideoId: adAssets.platformVideoId,
      fileName: adAssets.fileName,
      platformAdId: adDraftItems.platformAdId,
      primaryText: adDraftItems.primaryText,
      headline: adDraftItems.headline,
      description: adDraftItems.description,
      url: adDraftItems.url,
    })
    .from(adDraftItems)
    .innerJoin(adAssets, and(eq(adAssets.clientId, adDraftItems.clientId), eq(adAssets.id, adDraftItems.assetId)))
    .where(
      and(
        eq(adDraftItems.clientId, input.clientId),
        eq(adDraftItems.draftId, input.draftId),
        inArray(adDraftItems.id, [...input.itemIds]),
        isNull(adAssets.discardedAt),
        sql`${adAssets.acceptedAt} is not null`,
      ),
    );
  const byId = new Map(rows.map((row) => [row.id, row]));
  const missing = input.itemIds.filter((id) => !byId.has(id));
  if (missing.length > 0) {
    return { kind: "drifted", note: `${missing.length} approved ads are gone or lost their accepted visual` };
  }
  const reason = await creatorRightsProblem(db, { clientId: input.clientId, assetIds: rows.map((row) => row.assetId) });
  if (reason !== null) return { kind: "drifted", note: reason };
  return { kind: "ready", items: input.itemIds.flatMap((id) => byId.get(id) ?? []) };
}

export type PlacedItem = DraftScope & {
  readonly itemId: string;
  readonly platformAdId: string;
  readonly live: boolean;
};

export async function recordPlacedAd(db: Database, input: PlacedItem): Promise<void> {
  await db
    .update(adDraftItems)
    .set({ platformAdId: input.platformAdId, adStatus: input.live ? "active" : "paused" })
    .where(
      and(
        eq(adDraftItems.clientId, input.clientId),
        eq(adDraftItems.draftId, input.draftId),
        eq(adDraftItems.id, input.itemId),
      ),
    );
}

export async function recordUploadedVideo(
  db: Database,
  input: { readonly clientId: string; readonly assetId: string; readonly videoId: string },
): Promise<void> {
  await db
    .update(adAssets)
    .set({ platformVideoId: input.videoId })
    .where(and(eq(adAssets.clientId, input.clientId), eq(adAssets.id, input.assetId)));
}

export async function finishLaunch(
  db: Database,
  input: DraftScope & { readonly actionId: string; readonly complete: boolean },
): Promise<void> {
  await db
    .update(adDrafts)
    .set({ status: input.complete ? "launched" : "draft", updatedAt: sql`now()` })
    .where(and(ownDraft(input), eq(adDrafts.launchActionId, input.actionId), eq(adDrafts.status, "in_review")));
}

export async function declineLaunch(
  tx: Tx,
  input: { readonly clientId: string; readonly actionId: string },
): Promise<void> {
  await tx
    .update(adDrafts)
    .set({ status: "declined", updatedAt: sql`now()` })
    .where(
      and(
        eq(adDrafts.clientId, input.clientId),
        eq(adDrafts.launchActionId, input.actionId),
        eq(adDrafts.status, "in_review"),
      ),
    );
}
