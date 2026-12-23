import { LIMITS } from "@citeladder/core";
import { z } from "zod";
import { accountPath, createNodeOnce, listEdge, numericId, postNode, readNode, type MetaAdsConfig } from "./adapter.ts";
import {
  placeVideo,
  uploadImage,
  type AdMedia,
  type AdVideo,
  type LoadBytes,
  type MediaRefs,
  type UploadedVideo,
} from "./media.ts";
import { refusalOf } from "./refusals.ts";

export type NewAd = {
  readonly key: string;
  readonly label: string;
  readonly placedAdId: string | null;
  readonly campaignId: string;
  readonly adSetId: string;
  readonly media: AdMedia;
  readonly primaryText: string;
  readonly headline: string;
  readonly description: string;
  readonly link: string;
};

export type PlacedAd = { readonly key: string; readonly adId: string; readonly creativeId: string };

export type Progress = { readonly ad: PlacedAd; readonly live: boolean };

export type CreateAds = {
  readonly ads: readonly NewAd[];
  readonly idempotencyKey: string;
  readonly onVideo: (video: UploadedVideo) => Promise<void>;
  readonly refusal: (key: string) => Promise<string | null>;
  readonly onProgress: (progress: Progress) => Promise<void>;
};

export type CreateAdsResult =
  | { readonly kind: "launched"; readonly live: readonly PlacedAd[] }
  | {
      readonly kind: "stopped";
      readonly failedKey: string;
      readonly note: string;
      readonly live: readonly PlacedAd[];
      readonly paused: readonly PlacedAd[];
    }
  | { readonly kind: "waiting"; readonly note: string }
  | { readonly kind: "drifted"; readonly note: string }
  | { readonly kind: "refused"; readonly note: string };

const liveStatus = z.enum(["ACTIVE", "PAUSED", "ARCHIVED", "DELETED", "IN_PROCESS", "WITH_ISSUES"]);
const adSetSchema = z.object({ id: numericId, name: z.string(), campaign_id: numericId, status: liveStatus });
const listedAdSchema = z.object({
  id: numericId,
  name: z.string(),
  status: liveStatus,
  creative: z.object({ id: numericId }),
});
const placedSchema = z.object({
  id: numericId,
  status: liveStatus,
  adset_id: numericId,
  creative: z.object({ id: numericId }),
});
const createdSchema = z.object({ id: numericId });
const successSchema = z.object({ success: z.literal(true) });

const NAME_SEPARATOR = " | ";

export function launchName(ad: Pick<NewAd, "key" | "label">): string {
  const room = LIMITS.metaAdNameChars - NAME_SEPARATOR.length - ad.key.length - 3;
  return `${ad.label.slice(0, room).trim()}${NAME_SEPARATOR}cl-${ad.key}`;
}

type ExistingAd = { readonly adId: string; readonly creativeId: string; readonly name: string };
type Existing = readonly ExistingAd[];

function placedIn(existing: Existing | undefined, ad: Pick<NewAd, "key" | "placedAdId">): ExistingAd | undefined {
  return (
    existing?.find((row) => row.adId === ad.placedAdId) ?? existing?.find((row) => row.name.endsWith(`cl-${ad.key}`))
  );
}

async function existingInAdSet(cfg: MetaAdsConfig, adSetId: string): Promise<Existing> {
  const ads = await listEdge(cfg, {
    node: adSetId,
    edge: "ads",
    fields: "id,name,status,creative",
    schema: listedAdSchema,
  });
  return ads
    .filter((ad) => ad.status !== "ARCHIVED" && ad.status !== "DELETED")
    .map((ad) => ({ adId: ad.id, creativeId: ad.creative.id, name: ad.name }));
}

type Ctx = {
  readonly cfg: MetaAdsConfig;
  readonly input: CreateAds;
  readonly pageId: string;
  readonly existing: ReadonlyMap<string, Existing>;
  readonly videos: ReadonlyMap<string, string>;
  readonly hashes: Map<string, string>;
};

async function hashOf(ctx: Ctx, input: { readonly key: string; readonly image: LoadBytes }): Promise<string> {
  const known = ctx.hashes.get(input.key);
  if (known !== undefined) return known;
  const hash = await uploadImage(ctx.cfg, {
    image: input.image,
    idempotencyKey: `${ctx.input.idempotencyKey}:${input.key}:image`,
  });
  ctx.hashes.set(input.key, hash);
  return hash;
}

async function mediaRefs(ctx: Ctx, media: AdMedia): Promise<MediaRefs> {
  if (media.kind === "image") return { kind: "image", imageHash: await hashOf(ctx, media) };
  const videoId = ctx.videos.get(media.key);
  if (videoId === undefined) throw new Error(`video ${media.key} was not uploaded before its ad`);
  return { kind: "video", videoId, coverHash: await hashOf(ctx, { key: media.key, image: media.cover }) };
}

function storySpec(ad: NewAd, refs: MediaRefs) {
  const callToAction = { type: "SHOP_NOW", value: { link: ad.link } };
  switch (refs.kind) {
    case "image":
      return {
        link_data: {
          image_hash: refs.imageHash,
          link: ad.link,
          message: ad.primaryText,
          name: ad.headline,
          description: ad.description,
          call_to_action: callToAction,
        },
      };
    case "video":
      return {
        video_data: {
          video_id: refs.videoId,
          image_hash: refs.coverHash,
          message: ad.primaryText,
          title: ad.headline,
          link_description: ad.description,
          call_to_action: callToAction,
        },
      };
    default: {
      const unreachable: never = refs;
      return unreachable;
    }
  }
}

async function createCreative(ctx: Ctx, ad: NewAd): Promise<string> {
  const refs = await mediaRefs(ctx, ad.media);
  const created = createdSchema.parse(
    await createNodeOnce(ctx.cfg, {
      path: accountPath(ctx.cfg, "adcreatives"),
      body: { name: launchName(ad), object_story_spec: { page_id: ctx.pageId, ...storySpec(ad, refs) } },
      idempotencyKey: `${ctx.input.idempotencyKey}:${ad.key}:creative`,
    }),
  );
  return created.id;
}

type Created = { readonly ad: PlacedAd; readonly fresh: boolean };

async function createPausedAd(ctx: Ctx, ad: NewAd): Promise<Created> {
  const known = placedIn(ctx.existing.get(ad.adSetId), ad);
  if (known !== undefined) {
    return { ad: { key: ad.key, adId: known.adId, creativeId: known.creativeId }, fresh: false };
  }
  const creativeId = await createCreative(ctx, ad);
  const created = createdSchema.parse(
    await createNodeOnce(ctx.cfg, {
      path: accountPath(ctx.cfg, "ads"),
      body: {
        name: launchName(ad),
        adset_id: ad.adSetId,
        creative: { creative_id: creativeId },
        status: "PAUSED",
      },
      idempotencyKey: `${ctx.input.idempotencyKey}:${ad.key}:ad`,
    }),
  );
  return { ad: { key: ad.key, adId: created.id, creativeId }, fresh: true };
}

type Placed = { readonly kind: "placed"; readonly ad: PlacedAd; readonly active: boolean };
type Failed = { readonly kind: "failed"; readonly note: string; readonly left: PlacedAd | null };

async function readBack(
  ctx: Ctx,
  input: { readonly placed: PlacedAd; readonly adSetId: string },
): Promise<Placed | Failed> {
  const { placed, adSetId } = input;
  const read = await readNode(ctx.cfg, {
    id: placed.adId,
    fields: "id,status,adset_id,creative",
    schema: placedSchema,
  });
  const failed = (note: string): Failed => ({ kind: "failed", note, left: placed });
  if (read === null) return failed(`ad ${placed.adId} did not read back from Meta`);
  if (read.adset_id !== adSetId || read.creative.id !== placed.creativeId) {
    return failed(`ad ${placed.adId} reads back in ad set ${read.adset_id} with creative ${read.creative.id}`);
  }
  if (read.status !== "PAUSED" && read.status !== "ACTIVE") {
    return failed(`ad ${placed.adId} reads back as ${read.status}, expected PAUSED`);
  }
  return { kind: "placed", ad: placed, active: read.status === "ACTIVE" };
}

async function guarded<T>(run: () => Promise<T>): Promise<{ readonly kind: "ok"; readonly value: T } | Failed> {
  try {
    return { kind: "ok", value: await run() };
  } catch (error) {
    const refusal = refusalOf(error);
    if (refusal.kind !== "rejected") throw error;
    return { kind: "failed", note: refusal.note, left: null };
  }
}

async function placePaused(ctx: Ctx, ad: NewAd): Promise<Placed | Failed> {
  const created = await guarded(() => createPausedAd(ctx, ad));
  if (created.kind === "failed") return created;
  const { ad: placed, fresh } = created.value;
  if (fresh) await ctx.input.onProgress({ ad: placed, live: false });
  const read = await guarded(() => readBack(ctx, { placed, adSetId: ad.adSetId }));
  const result = read.kind === "failed" ? { ...read, left: placed } : read.value;
  if (!fresh && result.kind === "placed") await ctx.input.onProgress({ ad: placed, live: result.active });
  return result;
}

type AdSetTarget = { readonly campaignId: string; readonly adSetId: string };
type LaunchTarget = AdSetTarget & { readonly ads: readonly NewAd[] };

function targetsOf(ads: readonly NewAd[]): readonly LaunchTarget[] {
  const targets = new Map<string, LaunchTarget>();
  for (const ad of ads) {
    const { campaignId, adSetId } = ad;
    const id = `${campaignId}:${adSetId}`;
    targets.set(id, { campaignId, adSetId, ads: [...(targets.get(id)?.ads ?? []), ad] });
  }
  return [...targets.values()];
}

type AdSetState = { readonly name: string | null; readonly problem: string | null };

async function adSetState(cfg: MetaAdsConfig, target: AdSetTarget): Promise<AdSetState> {
  const adSet = await readNode(cfg, { id: target.adSetId, fields: "id,name,campaign_id,status", schema: adSetSchema });
  if (adSet === null) return { name: null, problem: `ad set ${target.adSetId} does not exist in Meta` };
  const { name } = adSet;
  if (adSet.campaign_id !== target.campaignId) {
    const problem = `ad set ${target.adSetId} belongs to campaign ${adSet.campaign_id}, expected ${target.campaignId}`;
    return { name, problem };
  }
  const usable = adSet.status === "ACTIVE" || adSet.status === "PAUSED";
  return { name, problem: usable ? null : `ad set ${target.adSetId} is ${adSet.status}` };
}

function overLimit(input: { readonly adSetId: string; readonly held: number; readonly added: number }): string | null {
  const { adSetId, held, added } = input;
  return added > 0 && held + added > LIMITS.metaAdsPerAdSet
    ? `ad set ${adSetId} has ${held} ads; ${added} more goes over Meta's limit of ${LIMITS.metaAdsPerAdSet}`
    : null;
}

export type AdSetAsk = AdSetTarget & { readonly ads: number };
export type AdSetAnswer = AdSetState & { readonly adSetId: string };

export async function checkAdSet(cfg: MetaAdsConfig, ask: AdSetAsk): Promise<AdSetAnswer> {
  const { adSetId } = ask;
  const state = await adSetState(cfg, ask);
  const held = state.problem === null ? (await existingInAdSet(cfg, adSetId)).length : 0;
  return { adSetId, name: state.name, problem: state.problem ?? overLimit({ adSetId, held, added: ask.ads }) };
}

type Checked =
  | { readonly kind: "clear"; readonly existing: ReadonlyMap<string, Existing> }
  | { readonly kind: "drifted" | "refused"; readonly note: string };

async function checkEveryAdSetInOrder(cfg: MetaAdsConfig, targets: readonly LaunchTarget[]): Promise<Checked> {
  const existing = new Map<string, Existing>();
  for (const target of targets) {
    const { adSetId } = target;
    const { problem } = await adSetState(cfg, target);
    if (problem !== null) return { kind: "drifted", note: problem };
    const ads = await existingInAdSet(cfg, adSetId);
    const added = target.ads.filter((ad) => placedIn(ads, ad) === undefined).length;
    const over = overLimit({ adSetId, held: ads.length, added });
    if (over !== null) return { kind: "refused", note: over };
    existing.set(adSetId, ads);
  }
  return { kind: "clear", existing };
}

type Videos =
  | { readonly kind: "ready"; readonly ids: ReadonlyMap<string, string> }
  | { readonly kind: "waiting" | "refused"; readonly note: string };

async function placeEveryVideoInOrder(cfg: MetaAdsConfig, input: CreateAds, unplaced: readonly NewAd[]) {
  const videos = new Map<string, AdVideo>();
  for (const { media } of unplaced) if (media.kind === "video") videos.set(media.key, media);
  const ids = new Map<string, string>();
  for (const media of videos.values()) {
    const placed = await guarded(() => placeVideo(cfg, { media, onUploaded: input.onVideo }));
    if (placed.kind === "failed") return { kind: "refused", note: placed.note } satisfies Videos;
    const state = placed.value;
    if (state.kind === "processing") {
      return { kind: "waiting", note: `Meta is still processing video ${state.videoId}` } satisfies Videos;
    }
    if (state.kind === "broken") {
      const note = `Meta could not use video ${state.videoId} (${state.status}); export it again and re-upload it`;
      return { kind: "refused", note } satisfies Videos;
    }
    ids.set(media.key, state.videoId);
  }
  return { kind: "ready", ids } satisfies Videos;
}

type Stop = { readonly key: string; readonly note: string };

async function placeAllPausedInOrder(ctx: Ctx) {
  const placed: Placed[] = [];
  for (const ad of ctx.input.ads) {
    const result = await placePaused(ctx, ad);
    if (result.kind === "failed") {
      const left = result.left === null ? [] : [{ kind: "placed" as const, ad: result.left, active: false }];
      return { placed: [...placed, ...left], failed: { key: ad.key, note: result.note } satisfies Stop };
    }
    placed.push(result);
  }
  return { placed, failed: null };
}

async function setActive(ctx: Ctx, entry: Placed): Promise<Failed | null> {
  if (entry.active) return null;
  const note = await ctx.input.refusal(entry.ad.key);
  if (note !== null) return { kind: "failed", note, left: null };
  const result = await guarded(() =>
    postNode(ctx.cfg, {
      path: `/${entry.ad.adId}`,
      body: { status: "ACTIVE" },
      idempotencyKey: `${ctx.input.idempotencyKey}:${entry.ad.key}:activate`,
    }),
  );
  if (result.kind === "failed") return result;
  return successSchema.safeParse(result.value).success
    ? null
    : { kind: "failed", note: `Meta did not confirm activating ad ${entry.ad.adId}`, left: null };
}

async function activate(ctx: Ctx, entry: Placed): Promise<Failed | null> {
  const failed = await setActive(ctx, entry);
  if (failed === null) await ctx.input.onProgress({ ad: entry.ad, live: true });
  return failed;
}

async function activateAllInOrder(ctx: Ctx, placed: readonly Placed[]) {
  const live: PlacedAd[] = [];
  for (const entry of placed) {
    const failed = await activate(ctx, entry);
    if (failed !== null) return { live, failed: { key: entry.ad.key, note: failed.note } satisfies Stop };
    live.push(entry.ad);
  }
  return { live, failed: null };
}

async function launch(cfg: MetaAdsConfig, input: CreateAds): Promise<CreateAdsResult> {
  if (cfg.pageId === null) return { kind: "refused", note: "no Facebook page is set for this client's ads" };
  const checked = await checkEveryAdSetInOrder(cfg, targetsOf(input.ads));
  if (checked.kind !== "clear") return checked;
  const { existing } = checked;
  const unplaced = input.ads.filter((ad) => placedIn(existing.get(ad.adSetId), ad) === undefined);
  const videos = await placeEveryVideoInOrder(cfg, input, unplaced);
  if (videos.kind !== "ready") return videos;
  const ctx: Ctx = { cfg, input, pageId: cfg.pageId, existing, videos: videos.ids, hashes: new Map() };
  const created = await placeAllPausedInOrder(ctx);
  if (created.failed !== null) {
    const live = created.placed.filter((entry) => entry.active).map((entry) => entry.ad);
    const paused = created.placed.filter((entry) => !entry.active).map((entry) => entry.ad);
    return { kind: "stopped", failedKey: created.failed.key, note: created.failed.note, live, paused };
  }
  const activated = await activateAllInOrder(ctx, created.placed);
  cfg.http.logger.info("meta ads launched", {
    adSets: checked.existing.size,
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

export async function createAds(cfg: MetaAdsConfig, input: CreateAds): Promise<CreateAdsResult> {
  try {
    return await launch(cfg, input);
  } catch (error) {
    const refusal = refusalOf(error);
    if (refusal.kind !== "throttled") throw error;
    return { kind: "waiting", note: `Meta asked to slow down. ${refusal.note}` };
  }
}
