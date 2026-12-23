import type { AssetStore } from "@citeladder/adapters/asset-store";
import {
  createAds,
  type AdMedia,
  type LoadBytes,
  type MetaAdsConfig,
  type NewAd,
  type PlacedAd,
  type Progress,
} from "@citeladder/adapters/meta-ads";
import { assetContentType } from "@citeladder/core";
import {
  creatorRightsProblem,
  finishLaunch,
  launchBatch,
  recordPlacedAd,
  recordUploadedVideo,
  type Database,
  type LaunchItem,
} from "@citeladder/db";
import type { Plan } from "./plan.ts";

export type LaunchStep = {
  readonly write: string;
  readonly result:
    | { readonly kind: "applied"; readonly ref: string }
    | { readonly kind: "drifted" | "refused"; readonly note: string };
};

export type LaunchOutcome =
  | { readonly kind: "executed"; readonly steps: readonly LaunchStep[] }
  | { readonly kind: "waiting"; readonly note: string }
  | {
      readonly kind: "aborted";
      readonly outcome: "drifted" | "refused";
      readonly note: string;
      readonly steps: readonly LaunchStep[];
    };

type LaunchPlan = Extract<Plan, { kind: "meta_launch" }>;

export type LaunchRun = {
  readonly db: Database;
  readonly meta: MetaAdsConfig;
  readonly assets: AssetStore;
  readonly clientId: string;
  readonly actionId: string;
  readonly key: string;
  readonly step: (step: LaunchStep) => void;
};

type Loaded =
  | { readonly kind: "loaded"; readonly media: ReadonlyMap<string, AdMedia> }
  | { readonly kind: "refused"; readonly note: string };

type AssetFields = Pick<LaunchItem, "assetId" | "assetKind" | "storageRef" | "coverRef" | "platformVideoId">;

function bytesOf(assets: AssetStore, ref: string): LoadBytes {
  return async () => {
    const stored = await assets.get(ref);
    if (stored === null) throw new Error(`${ref} left the asset store during the launch`);
    return stored.body;
  };
}

async function mediaOf(assets: AssetStore, item: AssetFields): Promise<AdMedia | null> {
  const contentType = assetContentType(item.storageRef);
  if (contentType === null || !(await assets.has(item.storageRef))) return null;
  if (item.assetKind === "image") return { kind: "image", key: item.assetId, image: bytesOf(assets, item.storageRef) };
  if (item.coverRef === null || !(await assets.has(item.coverRef))) return null;
  return {
    kind: "video",
    key: item.assetId,
    video: bytesOf(assets, item.storageRef),
    contentType,
    cover: bytesOf(assets, item.coverRef),
    uploadedId: item.platformVideoId,
  };
}

async function findMediaInOrder(assets: AssetStore, items: readonly LaunchItem[]): Promise<Loaded> {
  const unique = [...new Map(items.map((item) => [item.assetId, item])).values()];
  const media = new Map<string, AdMedia>();
  for (const item of unique) {
    const loaded = await mediaOf(assets, item);
    if (loaded === null) {
      return { kind: "refused", note: `the visual or cover of ad ${item.id} is missing from the asset store` };
    }
    media.set(item.assetId, loaded);
  }
  return { kind: "loaded", media };
}

function newAds(
  plan: LaunchPlan,
  input: { readonly items: readonly LaunchItem[]; readonly media: ReadonlyMap<string, AdMedia> },
): NewAd[] {
  const items = new Map(input.items.map((item) => [item.id, item]));
  return plan.adSets.flatMap(({ campaignId, adSetId, itemIds }) =>
    itemIds.flatMap((id) => {
      const item = items.get(id);
      const media = item === undefined ? undefined : input.media.get(item.assetId);
      if (item === undefined || media === undefined) return [];
      return [
        {
          key: item.id,
          label: item.fileName?.replace(/\.[a-z0-9]+$/i, "") ?? item.headline,
          placedAdId: item.platformAdId,
          campaignId,
          adSetId,
          media,
          primaryText: item.primaryText,
          headline: item.headline,
          description: item.description,
          link: item.url,
        },
      ];
    }),
  );
}

function listed(ads: readonly PlacedAd[]): string {
  return ads.length === 0 ? "none" : ads.map((ad) => `${ad.key} as ${ad.adId}`).join(", ");
}

export async function launchAds(run: LaunchRun, plan: LaunchPlan): Promise<LaunchOutcome> {
  const scope = { clientId: run.clientId, draftId: plan.draftId, actionId: run.actionId };
  const batch = await launchBatch(run.db, { ...scope, itemIds: plan.adSets.flatMap((adSet) => adSet.itemIds) });
  if (batch.kind === "drifted") return { kind: "aborted", outcome: "drifted", note: batch.note, steps: [] };
  const loaded = await findMediaInOrder(run.assets, batch.items);
  if (loaded.kind === "refused") return { kind: "aborted", outcome: "refused", note: loaded.note, steps: [] };
  const steps: LaunchStep[] = [];
  const onProgress = async ({ ad, live }: Progress) => {
    await recordPlacedAd(run.db, { ...scope, itemId: ad.key, platformAdId: ad.adId, live });
    const step = {
      write: `${live ? "activateAd" : "createAd"} ${ad.key}`,
      result: { kind: "applied", ref: ad.adId },
    } as const;
    steps.push(step);
    run.step(step);
  };
  const result = await createAds(run.meta, {
    ads: newAds(plan, { items: batch.items, media: loaded.media }),
    idempotencyKey: run.key,
    onVideo: ({ mediaKey, videoId }) =>
      recordUploadedVideo(run.db, { clientId: run.clientId, assetId: mediaKey, videoId }),
    refusal: (key) =>
      creatorRightsProblem(run.db, {
        clientId: run.clientId,
        assetIds: batch.items.filter((item) => item.id === key).map((item) => item.assetId),
      }),
    onProgress,
  });
  switch (result.kind) {
    case "drifted":
    case "refused":
      return { kind: "aborted", outcome: result.kind, note: result.note, steps: [] };
    case "waiting":
      return { kind: "waiting", note: result.note };
    case "launched":
      await finishLaunch(run.db, { ...scope, complete: true });
      return { kind: "executed", steps };
    case "stopped": {
      await finishLaunch(run.db, { ...scope, complete: false });
      const note = `stopped at ad ${result.failedKey}: ${result.note}. Went live: ${listed(result.live)}. Created paused: ${listed(result.paused)}.`;
      return {
        kind: "aborted",
        outcome: "refused",
        note,
        steps: [...steps, { write: `launchAd ${result.failedKey}`, result: { kind: "refused", note: result.note } }],
      };
    }
    default: {
      const unreachable: never = result;
      return unreachable;
    }
  }
}
