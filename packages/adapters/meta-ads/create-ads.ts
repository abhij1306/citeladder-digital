import { z } from "zod";
import { EngineHttpError } from "../kit/index.ts";
import { accountPath, listEdge, numericId, postNode, readNode, type MetaAdsConfig } from "./adapter.ts";

export type NewAd = {
  readonly key: string;
  readonly image: Uint8Array;
  readonly primaryText: string;
  readonly headline: string;
  readonly description: string;
  readonly link: string;
};

export type CreateAds = {
  readonly campaignId: string;
  readonly adSetId: string;
  readonly ads: readonly NewAd[];
  readonly idempotencyKey: string;
};

export type PlacedAd = { readonly key: string; readonly adId: string; readonly creativeId: string };

export type CreateAdsResult =
  | { readonly kind: "launched"; readonly live: readonly PlacedAd[] }
  | {
      readonly kind: "stopped";
      readonly failedKey: string;
      readonly note: string;
      readonly live: readonly PlacedAd[];
      readonly paused: readonly PlacedAd[];
    }
  | { readonly kind: "drifted"; readonly note: string }
  | { readonly kind: "refused"; readonly note: string };

const liveStatus = z.enum(["ACTIVE", "PAUSED", "ARCHIVED", "DELETED", "IN_PROCESS", "WITH_ISSUES"]);
const adSetSchema = z.object({ id: numericId, campaign_id: numericId, status: liveStatus });
const namedSchema = z.object({ id: numericId, name: z.string() });
const placedSchema = z.object({
  id: numericId,
  status: liveStatus,
  adset_id: numericId,
  creative: z.object({ id: numericId }),
});
const createdSchema = z.object({ id: numericId });
const imageSchema = z.object({
  images: z.record(z.string(), z.object({ hash: z.string().min(1) })),
});
const successSchema = z.object({ success: z.literal(true) });

export function launchName(key: string): string {
  return `cl-${key}`;
}

function rejectedNote(error: unknown): string | null {
  if (!(error instanceof EngineHttpError) || error.status < 400 || error.status >= 500 || error.status === 429) {
    return null;
  }
  return `Meta answered ${error.status}: ${error.body.slice(0, 300)}`;
}

type Existing = { readonly ads: ReadonlyMap<string, string>; readonly creatives: ReadonlyMap<string, string> };

async function existingByName(cfg: MetaAdsConfig): Promise<Existing> {
  const [ads, creatives] = await Promise.all([
    listEdge(cfg, { edge: "ads", fields: "id,name", schema: namedSchema }),
    listEdge(cfg, { edge: "adcreatives", fields: "id,name", schema: namedSchema }),
  ]);
  return {
    ads: new Map(ads.map((row) => [row.name, row.id])),
    creatives: new Map(creatives.map((row) => [row.name, row.id])),
  };
}

type Ctx = { readonly cfg: MetaAdsConfig; readonly input: CreateAds; readonly pageId: string; readonly existing: Existing };

async function uploadImage(ctx: Ctx, ad: NewAd): Promise<string> {
  const uploaded = imageSchema.parse(
    await postNode(ctx.cfg, {
      path: accountPath(ctx.cfg, "adimages"),
      body: { bytes: Buffer.from(ad.image).toString("base64") },
      idempotencyKey: `${ctx.input.idempotencyKey}:${ad.key}:image`,
    }),
  );
  const [first] = Object.values(uploaded.images);
  if (first === undefined) throw new Error(`Meta returned no image hash for ad ${ad.key}`);
  return first.hash;
}

async function creativeFor(ctx: Ctx, ad: NewAd): Promise<string> {
  const known = ctx.existing.creatives.get(launchName(ad.key));
  if (known !== undefined) return known;
  const imageHash = await uploadImage(ctx, ad);
  const created = createdSchema.parse(
    await postNode(ctx.cfg, {
      path: accountPath(ctx.cfg, "adcreatives"),
      body: {
        name: launchName(ad.key),
        object_story_spec: {
          page_id: ctx.pageId,
          link_data: {
            image_hash: imageHash,
            link: ad.link,
            message: ad.primaryText,
            name: ad.headline,
            description: ad.description,
            call_to_action: { type: "SHOP_NOW", value: { link: ad.link } },
          },
        },
      },
      idempotencyKey: `${ctx.input.idempotencyKey}:${ad.key}:creative`,
    }),
  );
  return created.id;
}

type Placed = { readonly kind: "placed"; readonly ad: PlacedAd; readonly active: boolean };
type Failed = { readonly kind: "failed"; readonly note: string };

async function placePaused(ctx: Ctx, ad: NewAd): Promise<Placed | Failed> {
  const creativeId = await creativeFor(ctx, ad);
  const adId =
    ctx.existing.ads.get(launchName(ad.key)) ??
    createdSchema.parse(
      await postNode(ctx.cfg, {
        path: accountPath(ctx.cfg, "ads"),
        body: {
          name: launchName(ad.key),
          adset_id: ctx.input.adSetId,
          creative: { creative_id: creativeId },
          status: "PAUSED",
        },
        idempotencyKey: `${ctx.input.idempotencyKey}:${ad.key}:ad`,
      }),
    ).id;
  const read = await readNode(ctx.cfg, { id: adId, fields: "id,status,adset_id,creative", schema: placedSchema });
  const placed = { key: ad.key, adId, creativeId };
  if (read === null) return { kind: "failed", note: `ad ${adId} did not read back from Meta` };
  if (read.adset_id !== ctx.input.adSetId || read.creative.id !== creativeId) {
    return { kind: "failed", note: `ad ${adId} reads back in ad set ${read.adset_id} with creative ${read.creative.id}` };
  }
  if (read.status !== "PAUSED" && read.status !== "ACTIVE") {
    return { kind: "failed", note: `ad ${adId} reads back as ${read.status}, expected PAUSED` };
  }
  return { kind: "placed", ad: placed, active: read.status === "ACTIVE" };
}

async function guarded<T>(run: () => Promise<T>): Promise<T | Failed> {
  try {
    return await run();
  } catch (error) {
    const note = rejectedNote(error);
    if (note === null) throw error;
    return { kind: "failed", note };
  }
}

function isFailed<T>(value: T | Failed): value is Failed {
  return typeof value === "object" && value !== null && "kind" in value && value.kind === "failed";
}

async function adSetDrift(cfg: MetaAdsConfig, input: CreateAds): Promise<string | null> {
  const adSet = await readNode(cfg, { id: input.adSetId, fields: "id,campaign_id,status", schema: adSetSchema });
  if (adSet === null) return `ad set ${input.adSetId} no longer exists in Meta`;
  if (adSet.campaign_id !== input.campaignId) {
    return `ad set ${input.adSetId} belongs to campaign ${adSet.campaign_id}, expected ${input.campaignId}`;
  }
  if (adSet.status !== "ACTIVE" && adSet.status !== "PAUSED") return `ad set ${input.adSetId} is ${adSet.status}`;
  return null;
}

async function placeAllPausedInOrder(ctx: Ctx) {
  const placed: Placed[] = [];
  for (const ad of ctx.input.ads) {
    const result = await guarded(() => placePaused(ctx, ad));
    if (isFailed(result)) return { placed, failed: { key: ad.key, note: result.note } };
    placed.push(result);
  }
  return { placed, failed: null };
}

async function activateAllInOrder(ctx: Ctx, placed: readonly Placed[]) {
  const live: PlacedAd[] = [];
  for (const entry of placed) {
    if (!entry.active) {
      const result = await guarded(() =>
        postNode(ctx.cfg, {
          path: `/${entry.ad.adId}`,
          body: { status: "ACTIVE" },
          idempotencyKey: `${ctx.input.idempotencyKey}:${entry.ad.key}:activate`,
        }),
      );
      if (isFailed(result) || !successSchema.safeParse(result).success) {
        const note = isFailed(result) ? result.note : `Meta did not confirm activating ad ${entry.ad.adId}`;
        return { live, failed: { key: entry.ad.key, note } };
      }
    }
    live.push(entry.ad);
  }
  return { live, failed: null };
}

export async function createAds(cfg: MetaAdsConfig, input: CreateAds): Promise<CreateAdsResult> {
  if (cfg.pageId === null) return { kind: "refused", note: "no Facebook page is set for this client's ads" };
  const drift = await adSetDrift(cfg, input);
  if (drift !== null) return { kind: "drifted", note: drift };
  const ctx: Ctx = { cfg, input, pageId: cfg.pageId, existing: await existingByName(cfg) };
  const created = await placeAllPausedInOrder(ctx);
  if (created.failed !== null) {
    const live = created.placed.filter((entry) => entry.active).map((entry) => entry.ad);
    const paused = created.placed.filter((entry) => !entry.active).map((entry) => entry.ad);
    return { kind: "stopped", failedKey: created.failed.key, note: created.failed.note, live, paused };
  }
  const activated = await activateAllInOrder(ctx, created.placed);
  cfg.http.logger.info("meta ads launched", {
    adSetId: input.adSetId,
    requested: input.ads.length,
    live: activated.live.length,
  });
  if (activated.failed === null) return { kind: "launched", live: activated.live };
  const liveKeys = new Set(activated.live.map((ad) => ad.key));
  return {
    kind: "stopped",
    failedKey: activated.failed.key,
    note: activated.failed.note,
    live: activated.live,
    paused: created.placed.filter((entry) => !liveKeys.has(entry.ad.key)).map((entry) => entry.ad),
  };
}
