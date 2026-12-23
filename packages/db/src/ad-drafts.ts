import { randomUUID } from "node:crypto";
import {
  addDays,
  adBriefSchema,
  generateAllowance,
  copyVariantsSchema,
  LIMITS,
  localDate,
  mediaGeneratorSchema,
  preScoreSchema,
  type AdAssetKind,
  type AdBrief,
  type AdCopyState,
  type AdDraftStatus,
  type AdPlacement,
  type CopyVariants,
  type GenerationUsage,
  type ConnectedGenerator,
  type MediaGeneratorConfig,
  type PastAd,
  type PreScore,
} from "@citeladder/core";
import { and, asc, count, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "./connection.ts";
import { creatorAdAssets } from "./creator-schema.ts";
import { cleanObject } from "./insights.ts";
import { adAssets, adDraftItems, adDrafts, auditLog, clients, competitors, mediaGenerator } from "./schema.ts";

export type DraftScope = { readonly clientId: string; readonly draftId: string };
export type Actor = { readonly id: string; readonly email: string };

export type NewAdDraft = {
  readonly brief: AdBrief;
  readonly briefActionId: string | null;
  readonly campaignRef: string;
  readonly adSetRef: string;
  readonly placement: AdPlacement;
};

export type AdAssetRow = {
  readonly id: string;
  readonly kind: AdAssetKind;
  readonly storageRef: string;
  readonly origin: "upload" | "generated";
  readonly model: string | null;
  readonly prompt: string | null;
  readonly accepted: boolean;
  readonly discarded: boolean;
  readonly fileName: string | null;
  readonly hasCover: boolean;
};

export type AdItemRow = {
  readonly id: string;
  readonly assetId: string;
  readonly campaignRef: string;
  readonly adSetRef: string;
  readonly adSetName: string | null;
  readonly primaryText: string;
  readonly headline: string;
  readonly description: string;
  readonly url: string;
  readonly score: PreScore;
  readonly critique: string | null;
  readonly adStatus: "paused" | "active";
  readonly platformAdId: string | null;
};

export type AdDraftDetail = {
  readonly id: string;
  readonly brief: AdBrief;
  readonly briefActionId: string | null;
  readonly launchActionId: string | null;
  readonly campaignRef: string;
  readonly adSetRef: string;
  readonly placement: AdPlacement;
  readonly status: AdDraftStatus;
  readonly copyState: AdCopyState;
  readonly copy: CopyVariants | null;
  readonly copyError: string | null;
  readonly visual: VisualState;
  readonly assets: readonly AdAssetRow[];
  readonly items: readonly AdItemRow[];
};

export type VisualState =
  { readonly kind: "idle" } | { readonly kind: "making" } | { readonly kind: "failed"; readonly reason: string };

export type AdDraftSummary = {
  readonly id: string;
  readonly brief: AdBrief;
  readonly status: AdDraftStatus;
  readonly items: number;
  readonly updatedAt: Date;
};

export function createAdDraft(
  db: Database,
  input: { readonly clientId: string; readonly actor: Actor; readonly draft: NewAdDraft },
): Promise<string> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(adDrafts)
      .values({
        clientId: input.clientId,
        brief: adBriefSchema.parse(input.draft.brief),
        briefActionId: input.draft.briefActionId,
        campaignRef: input.draft.campaignRef,
        adSetRef: input.draft.adSetRef,
        placement: input.draft.placement,
        createdBy: input.actor.id,
      })
      .returning({ id: adDrafts.id });
    if (row === undefined) throw new Error("ad draft insert returned no row");
    await tx.insert(auditLog).values({
      actor: input.actor.email,
      verb: "ad_draft.create",
      target: `ad_draft:${input.clientId}:${row.id}`,
      payload: { brief_action_id: input.draft.briefActionId },
    });
    return row.id;
  });
}

export async function listAdDrafts(
  db: Database,
  clientId: string,
  status?: AdDraftStatus,
): Promise<readonly AdDraftSummary[]> {
  const rows = await db
    .select({
      id: adDrafts.id,
      brief: adDrafts.brief,
      status: adDrafts.status,
      updatedAt: adDrafts.updatedAt,
      items: sql<number>`(select count(*)::int from ${adDraftItems} where ${adDraftItems.clientId} = ${adDrafts.clientId} and ${adDraftItems.draftId} = ${adDrafts.id})`,
    })
    .from(adDrafts)
    .where(and(eq(adDrafts.clientId, clientId), status === undefined ? undefined : eq(adDrafts.status, status)))
    .orderBy(desc(adDrafts.updatedAt))
    .limit(LIMITS.adDraftRows);
  return rows.map((row) => ({ ...row, brief: adBriefSchema.parse(row.brief), items: Number(row.items) }));
}

function assetRow(row: typeof adAssets.$inferSelect): AdAssetRow {
  return {
    id: row.id,
    kind: row.kind,
    storageRef: row.storageRef,
    origin: row.origin,
    model: row.model,
    prompt: row.prompt,
    accepted: row.acceptedAt !== null,
    discarded: row.discardedAt !== null,
    fileName: row.fileName,
    hasCover: row.coverRef !== null,
  };
}

const LOST_VISUAL = "The last visual did not arrive in time. Check your generator account before you try again.";

function visualState(draft: typeof adDrafts.$inferSelect): VisualState {
  if (draft.visualError !== null) return { kind: "failed", reason: draft.visualError };
  if (draft.visualRequestedAt === null) return { kind: "idle" };
  const age = Date.now() - draft.visualRequestedAt.getTime();
  return age < LIMITS.adVisualStaleSeconds * 1_000 ? { kind: "making" } : { kind: "failed", reason: LOST_VISUAL };
}

export async function adDraftById(db: Database, scope: DraftScope): Promise<AdDraftDetail | null> {
  const [draft] = await db
    .select()
    .from(adDrafts)
    .where(and(eq(adDrafts.clientId, scope.clientId), eq(adDrafts.id, scope.draftId)));
  if (draft === undefined) return null;
  const owned = (table: typeof adAssets | typeof adDraftItems) =>
    and(eq(table.clientId, scope.clientId), eq(table.draftId, scope.draftId));
  const [assets, items] = await Promise.all([
    db
      .select()
      .from(adAssets)
      .where(owned(adAssets))
      .orderBy(asc(adAssets.createdAt), asc(adAssets.id))
      .limit(LIMITS.adDraftAssets),
    db
      .select()
      .from(adDraftItems)
      .where(owned(adDraftItems))
      .orderBy(asc(adDraftItems.createdAt), asc(adDraftItems.id))
      .limit(LIMITS.adDraftItems),
  ]);
  return {
    id: draft.id,
    brief: adBriefSchema.parse(draft.brief),
    briefActionId: draft.briefActionId,
    launchActionId: draft.launchActionId,
    campaignRef: draft.campaignRef,
    adSetRef: draft.adSetRef,
    placement: draft.placement,
    status: draft.status,
    copyState: draft.copyState,
    copy: draft.copyVariants === null ? null : copyVariantsSchema.parse(draft.copyVariants),
    copyError: draft.copyError,
    visual: visualState(draft),
    assets: assets.map(assetRow),
    items: items.map((item) => ({
      id: item.id,
      assetId: item.assetId,
      campaignRef: item.campaignRef,
      adSetRef: item.adSetRef,
      adSetName: item.adSetName,
      primaryText: item.primaryText,
      headline: item.headline,
      description: item.description,
      url: item.url,
      score: preScoreSchema.parse(item.scoreBasis),
      critique: item.critique,
      adStatus: item.adStatus,
      platformAdId: item.platformAdId,
    })),
  };
}

function ownDraft(scope: DraftScope) {
  return and(eq(adDrafts.clientId, scope.clientId), eq(adDrafts.id, scope.draftId));
}

export async function setCopyWriting(db: Database, scope: DraftScope): Promise<boolean> {
  const rows = await db
    .update(adDrafts)
    .set({ copyState: "writing", copyError: null, updatedAt: sql`now()` })
    .where(
      and(
        ownDraft(scope),
        eq(adDrafts.status, "draft"),
        sql`(${adDrafts.copyState} <> 'writing' or ${adDrafts.updatedAt} < now() - make_interval(secs => ${LIMITS.adCopyStaleSeconds}))`,
      ),
    )
    .returning({ id: adDrafts.id });
  return rows.length > 0;
}

export async function saveCopy(db: Database, input: DraftScope & { readonly copy: CopyVariants }): Promise<void> {
  await db
    .update(adDrafts)
    .set({
      copyState: "ready",
      copyVariants: copyVariantsSchema.parse(input.copy),
      copyError: null,
      updatedAt: sql`now()`,
    })
    .where(and(ownDraft(input), eq(adDrafts.copyState, "writing")));
}

export async function failCopy(db: Database, input: DraftScope & { readonly reason: string }): Promise<void> {
  await db
    .update(adDrafts)
    .set({
      copyState: "failed",
      copyError: input.reason.slice(0, LIMITS.externalTextBytes / 4),
      updatedAt: sql`now()`,
    })
    .where(and(ownDraft(input), eq(adDrafts.copyState, "writing")));
}

export async function startVisual(db: Database, scope: DraftScope): Promise<string | null> {
  const requestId = randomUUID();
  const rows = await db
    .update(adDrafts)
    .set({ visualRequestId: requestId, visualRequestedAt: sql`now()`, visualError: null })
    .where(
      and(
        ownDraft(scope),
        eq(adDrafts.status, "draft"),
        sql`(${adDrafts.visualRequestedAt} is null or ${adDrafts.visualRequestedAt} < now() - make_interval(secs => ${LIMITS.adVisualStaleSeconds}))`,
      ),
    )
    .returning({ id: adDrafts.id });
  return rows.length === 0 ? null : requestId;
}

export type VisualRequest = DraftScope & { readonly requestId: string };

const ownVisual = (request: VisualRequest) => and(ownDraft(request), eq(adDrafts.visualRequestId, request.requestId));

export async function claimVisual(db: Database, request: VisualRequest): Promise<boolean> {
  const rows = await db
    .update(adDrafts)
    .set({ visualRequestedAt: sql`now()` })
    .where(ownVisual(request))
    .returning({ id: adDrafts.id });
  return rows.length > 0;
}

export async function endVisual(db: Database, input: VisualRequest & { readonly error: string | null }): Promise<void> {
  await db
    .update(adDrafts)
    .set({
      visualRequestId: null,
      visualRequestedAt: null,
      visualError: input.error?.slice(0, LIMITS.externalTextBytes / 4) ?? null,
    })
    .where(ownVisual(input));
}

export type NewAdAsset =
  | {
      readonly origin: "upload";
      readonly id: string;
      readonly kind: AdAssetKind;
      readonly storageRef: string;
      readonly fileName: string | null;
      readonly coverRef: string | null;
    }
  | {
      readonly origin: "generated";
      readonly id: string;
      readonly kind: AdAssetKind;
      readonly storageRef: string;
      readonly generatorKind: ConnectedGenerator["kind"];
      readonly model: string;
      readonly prompt: string;
      readonly costPaise: number;
    };

export type GenerationCap = { readonly config: MediaGeneratorConfig; readonly at: Date };

export function insertAdAssets(
  db: Database,
  input: DraftScope & {
    readonly actor: Actor;
    readonly assets: readonly NewAdAsset[];
    readonly cap?: GenerationCap;
    readonly deliverableId?: string;
  },
): Promise<"saved" | "full" | "capped"> {
  if (input.assets.length === 0) return Promise.resolve("saved");
  return db.transaction(async (tx) => {
    if (input.cap !== undefined) {
      await tx.select({ id: clients.id }).from(clients).where(eq(clients.id, input.clientId)).for("update");
      const usage = await generationUsage(tx, { clientId: input.clientId, at: input.cap.at });
      const allowance = generateAllowance(input.cap.config, usage);
      if (allowance.kind !== "allowed" || allowance.candidates < input.assets.length) return "capped";
    }
    await tx.select({ id: adDrafts.id }).from(adDrafts).where(ownDraft(input)).for("update");
    const [held] = await tx
      .select({ n: count() })
      .from(adAssets)
      .where(and(eq(adAssets.clientId, input.clientId), eq(adAssets.draftId, input.draftId)));
    if ((held?.n ?? 0) + input.assets.length > LIMITS.adDraftAssets) return "full";
    await tx.insert(adAssets).values(
      input.assets.map((asset) => ({
        id: asset.id,
        clientId: input.clientId,
        draftId: input.draftId,
        kind: asset.kind,
        storageRef: asset.storageRef,
        origin: asset.origin,
        createdBy: input.actor.id,
        ...(asset.origin === "upload"
          ? {
              acceptedBy: input.actor.id,
              acceptedAt: sql`now()`,
              fileName: asset.fileName,
              coverRef: asset.coverRef,
            }
          : {
              generatorKind: asset.generatorKind,
              model: asset.model,
              prompt: asset.prompt,
              costPaise: asset.costPaise,
            }),
      })),
    );
    const { clientId, deliverableId } = input;
    if (deliverableId !== undefined) {
      await tx
        .insert(creatorAdAssets)
        .values(input.assets.map((asset) => ({ clientId, assetId: asset.id, deliverableId })));
    }
    await tx
      .update(adDrafts)
      .set({ updatedAt: sql`now()` })
      .where(ownDraft(input));
    await tx.insert(auditLog).values({
      actor: input.actor.email,
      verb: input.assets[0]?.origin === "generated" ? "ad_asset.generate" : "ad_asset.upload",
      target: `ad_draft:${input.clientId}:${input.draftId}`,
      payload: { assets: input.assets.map((asset) => asset.id) },
    });
    return "saved";
  });
}

export async function draftAssetRoom(db: Database, scope: DraftScope): Promise<number> {
  const [held] = await db
    .select({ n: count() })
    .from(adAssets)
    .where(and(eq(adAssets.clientId, scope.clientId), eq(adAssets.draftId, scope.draftId)));
  return LIMITS.adDraftAssets - (held?.n ?? 0);
}

export type AssetDecision = "accept" | "discard";

export function decideAdAsset(
  db: Database,
  input: {
    readonly clientId: string;
    readonly assetId: string;
    readonly actor: Actor;
    readonly decision: AssetDecision;
  },
): Promise<"decided" | "not_found"> {
  return db.transaction(async (tx) => {
    const pending = and(
      eq(adAssets.clientId, input.clientId),
      eq(adAssets.id, input.assetId),
      eq(adAssets.origin, "generated"),
      isNull(adAssets.acceptedAt),
      isNull(adAssets.discardedAt),
    );
    const set =
      input.decision === "accept"
        ? { acceptedBy: input.actor.id, acceptedAt: sql`now()` }
        : { discardedAt: sql`now()` };
    const rows = await tx.update(adAssets).set(set).where(pending).returning({ draftId: adAssets.draftId });
    const draftId = rows[0]?.draftId;
    if (draftId === undefined) return "not_found";
    await tx
      .update(adDrafts)
      .set({ updatedAt: sql`now()` })
      .where(ownDraft({ clientId: input.clientId, draftId }));
    await tx.insert(auditLog).values({
      actor: input.actor.email,
      verb: `ad_asset.${input.decision}`,
      target: `ad_asset:${input.clientId}:${input.assetId}`,
      payload: { draft_id: draftId },
    });
    return "decided";
  });
}

export async function adAssetRef(
  db: Database,
  input: DraftScope & { readonly assetId: string; readonly part: "file" | "cover" },
): Promise<string | null> {
  const [row] = await db
    .select({ ref: input.part === "file" ? adAssets.storageRef : adAssets.coverRef })
    .from(adAssets)
    .where(
      and(eq(adAssets.clientId, input.clientId), eq(adAssets.draftId, input.draftId), eq(adAssets.id, input.assetId)),
    );
  return row?.ref ?? null;
}

export function setAdAssetCover(
  db: Database,
  input: DraftScope & { readonly assetId: string; readonly coverRef: string; readonly actor: Actor },
): Promise<"saved" | "not_found"> {
  return db.transaction(async (tx) => {
    const [draft] = await tx
      .select({ launchActionId: adDrafts.launchActionId })
      .from(adDrafts)
      .where(and(ownDraft(input), eq(adDrafts.status, "draft")))
      .for("update");
    if (draft === undefined) return "not_found";
    const rows = await tx
      .update(adAssets)
      .set({ coverRef: input.coverRef })
      .where(
        and(
          eq(adAssets.clientId, input.clientId),
          eq(adAssets.draftId, input.draftId),
          eq(adAssets.id, input.assetId),
          eq(adAssets.kind, "video"),
          draft.launchActionId === null ? undefined : isNull(adAssets.coverRef),
        ),
      )
      .returning({ id: adAssets.id });
    if (rows.length === 0) return "not_found";
    await tx.insert(auditLog).values({
      actor: input.actor.email,
      verb: "ad_asset.cover",
      target: `ad_asset:${input.clientId}:${input.assetId}`,
      payload: { draft_id: input.draftId },
    });
    return "saved";
  });
}

export type NewAdItem = {
  readonly id: string;
  readonly assetId: string;
  readonly campaignRef: string;
  readonly adSetRef: string;
  readonly adSetName: string | null;
  readonly primaryText: string;
  readonly headline: string;
  readonly description: string;
  readonly url: string;
  readonly utm: string;
  readonly score: PreScore;
  readonly critique: string | null;
};

export type AddItemsOutcome = "added" | "not_found" | "asset_not_ready" | "full" | "ad_set_full" | "sent_before";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

const ownItems = (scope: DraftScope) =>
  and(eq(adDraftItems.clientId, scope.clientId), eq(adDraftItems.draftId, scope.draftId));

async function lockOpenDraft(tx: Tx, scope: DraftScope) {
  const [draft] = await tx
    .select({ status: adDrafts.status, launchActionId: adDrafts.launchActionId })
    .from(adDrafts)
    .where(ownDraft(scope))
    .for("update");
  if (draft === undefined) return "not_found";
  if (draft.status !== "draft") return "sent_before";
  return draft;
}

async function assetsReady(tx: Tx, input: DraftScope & { readonly assetIds: readonly string[] }): Promise<boolean> {
  const unique = [...new Set(input.assetIds)];
  const rows = await tx
    .select({ id: adAssets.id })
    .from(adAssets)
    .where(
      and(
        eq(adAssets.clientId, input.clientId),
        eq(adAssets.draftId, input.draftId),
        inArray(adAssets.id, unique),
        isNull(adAssets.discardedAt),
        sql`${adAssets.acceptedAt} is not null`,
      ),
    );
  return rows.length === unique.length;
}

async function roomFor(
  tx: Tx,
  scope: DraftScope,
  items: readonly NewAdItem[],
): Promise<"room" | "full" | "ad_set_full"> {
  const held = await tx.select({ adSetRef: adDraftItems.adSetRef }).from(adDraftItems).where(ownItems(scope));
  if (held.length + items.length > LIMITS.adDraftItems) return "full";
  const perAdSet = new Map<string, number>();
  for (const { adSetRef } of [...held, ...items]) perAdSet.set(adSetRef, (perAdSet.get(adSetRef) ?? 0) + 1);
  return Math.max(...perAdSet.values()) > LIMITS.metaAdsPerAdSet ? "ad_set_full" : "room";
}

class Refused extends Error {
  readonly outcome: Exclude<AddItemsOutcome, "added">;

  constructor(outcome: Exclude<AddItemsOutcome, "added">) {
    super(`ads not added: ${outcome}`);
    this.outcome = outcome;
  }
}

export type AddItems = DraftScope & {
  readonly actor: Actor;
  readonly items: readonly NewAdItem[];
  readonly replace: boolean;
};

async function insertItems(tx: Tx, input: AddItems): Promise<void> {
  const draft = await lockOpenDraft(tx, input);
  if (typeof draft === "string") throw new Refused(draft);
  if (!(await assetsReady(tx, { ...input, assetIds: input.items.map((item) => item.assetId) }))) {
    throw new Refused("asset_not_ready");
  }
  if (input.replace) {
    if (draft.launchActionId !== null) throw new Refused("sent_before");
    await tx.delete(adDraftItems).where(ownItems(input));
  }
  const room = await roomFor(tx, input, input.items);
  if (room !== "room") throw new Refused(room);
  await tx.insert(adDraftItems).values(
    input.items.map(({ score, ...item }, index) => ({
      ...item,
      clientId: input.clientId,
      draftId: input.draftId,
      score: score.kind === "scored" ? score.score : null,
      scoreBasis: score,
      createdAt: sql`now() + ${index} * interval '1 microsecond'`,
    })),
  );
  await tx
    .update(adDrafts)
    .set({ updatedAt: sql`now()` })
    .where(ownDraft(input));
  await tx.insert(auditLog).values({
    actor: input.actor.email,
    verb: "ad_draft.add_ads",
    target: `ad_draft:${input.clientId}:${input.draftId}`,
    payload: {
      item_ids: input.items.map((item) => item.id),
      ad_sets: [...new Set(input.items.map((item) => item.adSetRef))],
      replaced: input.replace,
    },
  });
}

export async function addAdItems(db: Database, input: AddItems): Promise<AddItemsOutcome> {
  if (input.items.length === 0) return "added";
  try {
    await db.transaction((tx) => insertItems(tx, input));
    return "added";
  } catch (error) {
    if (error instanceof Refused) return error.outcome;
    throw error;
  }
}

export function removeAdItem(
  db: Database,
  input: DraftScope & { readonly itemId: string; readonly actor: Actor },
): Promise<"removed" | "not_found" | "sent_before"> {
  return db.transaction(async (tx) => {
    const draft = await lockOpenDraft(tx, input);
    if (typeof draft === "string") return draft;
    if (draft.launchActionId !== null) return "sent_before";
    const rows = await tx
      .delete(adDraftItems)
      .where(and(ownItems(input), eq(adDraftItems.id, input.itemId)))
      .returning({ id: adDraftItems.id });
    if (rows.length === 0) return "not_found";
    await tx
      .update(adDrafts)
      .set({ updatedAt: sql`now()` })
      .where(ownDraft(input));
    await tx.insert(auditLog).values({
      actor: input.actor.email,
      verb: "ad_draft.remove_ad",
      target: `ad_draft:${input.clientId}:${input.draftId}`,
      payload: { item_id: input.itemId },
    });
    return "removed";
  });
}

const OFF: MediaGeneratorConfig = { kind: "none" };

export async function mediaGeneratorConfig(db: Pick<Database, "select">): Promise<MediaGeneratorConfig> {
  const [row] = await db.select().from(mediaGenerator).where(eq(mediaGenerator.id, 1));
  if (row?.enabled !== true) return OFF;
  const parsed = mediaGeneratorSchema.safeParse({
    kind: row.kind,
    endpoint: row.endpoint,
    ...(row.kind === "mcp" ? { tool: row.tool } : {}),
    ...(row.kind === "runway" ? { seconds: row.seconds } : {}),
    model: row.model,
    secret_ref: row.secretRef,
    monthly_count_cap: row.monthlyCountCap,
    monthly_paise_cap: row.monthlyPaiseCap,
    cost_per_generation_paise: row.costPerGenerationPaise,
  });
  return parsed.success && row.kind !== "none" ? parsed.data : OFF;
}

export async function lockMediaGenerator(db: Pick<Database, "select">): Promise<void> {
  await db.select({ id: mediaGenerator.id }).from(mediaGenerator).where(eq(mediaGenerator.id, 1)).for("update");
}

export async function setMediaGenerator(db: Pick<Database, "insert">, input: MediaGeneratorConfig): Promise<void> {
  const config = mediaGeneratorSchema.parse(input);
  const values =
    config.kind === "none"
      ? {
          kind: "none" as const,
          endpoint: null,
          tool: null,
          model: null,
          seconds: null,
          secretRef: null,
          monthlyCountCap: 0,
          monthlyPaiseCap: 0,
          costPerGenerationPaise: 0,
          enabled: false,
        }
      : {
          kind: config.kind,
          endpoint: config.endpoint,
          tool: config.kind === "mcp" ? config.tool : null,
          model: config.model,
          seconds: config.kind === "runway" ? config.seconds : null,
          secretRef: config.secret_ref,
          monthlyCountCap: config.monthly_count_cap,
          monthlyPaiseCap: config.monthly_paise_cap,
          costPerGenerationPaise: config.cost_per_generation_paise,
          enabled: true,
        };
  await db
    .insert(mediaGenerator)
    .values({ id: 1, ...values })
    .onConflictDoUpdate({ target: mediaGenerator.id, set: { ...values, updatedAt: sql`now()` } });
}

export async function generationUsage(
  db: Pick<Database, "select">,
  input: { readonly clientId: string; readonly at: Date },
): Promise<GenerationUsage> {
  const [client] = await db.select({ tz: clients.timezone }).from(clients).where(eq(clients.id, input.clientId));
  const timeZone = client?.tz ?? "UTC";
  const monthStart = `${localDate(input.at, timeZone).slice(0, 7)}-01`;
  const [row] = await db
    .select({ n: count(), paise: sql<string>`coalesce(sum(${adAssets.costPaise}), 0)::text` })
    .from(adAssets)
    .where(
      and(
        eq(adAssets.clientId, input.clientId),
        eq(adAssets.origin, "generated"),
        gte(adAssets.createdAt, sql`(${monthStart}::timestamp at time zone ${timeZone})`),
      ),
    );
  return { count: row?.n ?? 0, paise: Number(row?.paise ?? 0) };
}

const pastAdSchema = z.object({ campaign: z.string(), matched_return: z.coerce.number() });

export async function adHistory(
  db: Database,
  input: { readonly clientId: string; readonly timeZone: string; readonly at: Date },
): Promise<readonly PastAd[]> {
  const to = addDays(localDate(input.at, input.timeZone), 1);
  const from = sql`(${to}::date - make_interval(months => ${LIMITS.adScoreHistoryMonths}))::date`;
  const adDaily = cleanObject(input.clientId, "ad_daily");
  const attribution = cleanObject(input.clientId, "order_attribution");
  const orders = cleanObject(input.clientId, "period_orders");
  const rows = await db.execute(sql`
    with spend as (
      select platform, campaign_id, ad_id, sum(spend_paise) as spend
      from ${adDaily} where date >= ${from} and date < ${to}::date
      group by platform, campaign_id, ad_id having sum(spend_paise) > 0
    ),
    campaign_spend as (
      select platform, campaign_id, sum(spend) as spend from spend group by platform, campaign_id
    ),
    matched as (
      select a.platform, a.campaign_id, sum(o.total_paise) as revenue
      from ${orders}(${from}, ${to}::date, ${input.timeZone}) o
      join ${attribution} a on a.order_id = o.order_id
      where a.method in ('coupon', 'utm') and a.campaign_id is not null
      group by a.platform, a.campaign_id
    )
    select s.platform || ':' || s.campaign_id as campaign, m.revenue::float8 / c.spend::float8 as matched_return
    from spend s
    join campaign_spend c on c.platform = s.platform and c.campaign_id = s.campaign_id
    join matched m on m.platform = s.platform and m.campaign_id = s.campaign_id
    where m.revenue > 0
    limit ${LIMITS.adScoreHistoryRows}
  `);
  return rows.map((row) => {
    const parsed = pastAdSchema.parse(row);
    return { campaign: parsed.campaign, matchedReturn: parsed.matched_return };
  });
}

export type DraftCampaign = { readonly ref: string; readonly name: string; readonly utmCampaign: string | null };
export type DraftProduct = { readonly id: string; readonly title: string; readonly url: string | null };

const campaignSchema = z.object({ campaign_id: z.string(), name: z.string(), utm_campaign: z.string().nullable() });
const productSchema = z.object({ product_id: z.string(), title: z.string(), url: z.string().nullable() });

export async function draftChoices(
  db: Database,
  clientId: string,
): Promise<{ readonly campaigns: readonly DraftCampaign[]; readonly products: readonly DraftProduct[] }> {
  const [campaigns, products] = await Promise.all([
    db.execute(
      sql`select campaign_id, name, utm_campaign from ${cleanObject(clientId, "campaigns")} where platform = 'meta' order by name limit ${LIMITS.campaignRows}`,
    ),
    db.execute(
      sql`select product_id, title, url from ${cleanObject(clientId, "products")} where status = 'active' order by title limit ${LIMITS.adDraftProducts}`,
    ),
  ]);
  return {
    campaigns: campaigns.map((row) => {
      const parsed = campaignSchema.parse(row);
      return { ref: `meta:${parsed.campaign_id}`, name: parsed.name, utmCampaign: parsed.utm_campaign };
    }),
    products: products.map((row) => {
      const parsed = productSchema.parse(row);
      return { id: parsed.product_id, title: parsed.title, url: parsed.url };
    }),
  };
}

export async function competitorNames(db: Database, clientId: string): Promise<readonly string[]> {
  const rows = await db.select({ name: competitors.name }).from(competitors).where(eq(competitors.clientId, clientId));
  return rows.map((row) => row.name);
}

const draftProductSchema = z.object({ title: z.string(), mrp_paise: z.coerce.number().int().nullable() });

export async function draftProduct(
  db: Database,
  input: { readonly clientId: string; readonly productId: string },
): Promise<{ readonly title: string; readonly mrpPaise: number | null } | null> {
  const [row] = await db.execute(
    sql`select title, mrp_paise from ${cleanObject(input.clientId, "products")} where product_id = ${input.productId}`,
  );
  if (row === undefined) return null;
  const parsed = draftProductSchema.parse(row);
  return { title: parsed.title, mrpPaise: parsed.mrp_paise };
}
