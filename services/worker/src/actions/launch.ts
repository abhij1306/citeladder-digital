import type { AssetStore } from "@citeladder/adapters/asset-store";
import { createAds, type MetaAdsConfig, type NewAd, type PlacedAd, type Progress } from "@citeladder/adapters/meta-ads";
import { finishLaunch, launchBatch, recordPlacedAd, type Database, type LaunchItem } from "@citeladder/db";
import type { Plan } from "./plan.ts";

export type LaunchStep = {
  readonly write: string;
  readonly result:
    | { readonly kind: "applied"; readonly ref: string }
    | { readonly kind: "drifted" | "refused"; readonly note: string };
};

export type LaunchOutcome =
  | { readonly kind: "executed"; readonly steps: readonly LaunchStep[] }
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
  { readonly kind: "loaded"; readonly ads: readonly NewAd[] } | { readonly kind: "refused"; readonly note: string };

async function loadImages(assets: AssetStore, items: readonly LaunchItem[]): Promise<Loaded> {
  const video = items.find((item) => item.assetKind !== "image");
  if (video !== undefined)
    return { kind: "refused", note: `ad ${video.id} uses a video; video ads are launched by hand` };
  const refs = [...new Set(items.map((item) => item.storageRef))];
  const stored = await Promise.all(refs.map(async (ref) => [ref, await assets.get(ref)] as const));
  const bodies = new Map(stored.flatMap(([ref, asset]) => (asset === null ? [] : [[ref, asset.body] as const])));
  const ads: NewAd[] = [];
  for (const item of items) {
    const image = bodies.get(item.storageRef);
    if (image === undefined) {
      return { kind: "refused", note: `the visual of ad ${item.id} is missing from the asset store` };
    }
    ads.push({
      key: item.id,
      image,
      primaryText: item.primaryText,
      headline: item.headline,
      description: item.description,
      link: item.url,
    });
  }
  return { kind: "loaded", ads };
}

function listed(ads: readonly PlacedAd[]): string {
  return ads.length === 0 ? "none" : ads.map((ad) => `${ad.key} as ${ad.adId}`).join(", ");
}

export async function launchAds(run: LaunchRun, plan: LaunchPlan): Promise<LaunchOutcome> {
  const scope = { clientId: run.clientId, draftId: plan.draftId, actionId: run.actionId };
  const batch = await launchBatch(run.db, { ...scope, itemIds: plan.itemIds });
  if (batch.kind === "drifted") return { kind: "aborted", outcome: "drifted", note: batch.note, steps: [] };
  const loaded = await loadImages(run.assets, batch.items);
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
    campaignId: plan.campaignId,
    adSetId: plan.adSetId,
    ads: loaded.ads,
    idempotencyKey: run.key,
    onProgress,
  });
  switch (result.kind) {
    case "drifted":
    case "refused":
      return { kind: "aborted", outcome: result.kind, note: result.note, steps: [] };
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
