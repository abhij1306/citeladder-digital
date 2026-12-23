import type { PullResult, PullSource } from "@citeladder/adapters/competitor-ads";
import { addDays, LIMITS, localDate, type Logger } from "@citeladder/core";
import {
  competitorPullRefs,
  savePulledCompetitorAds,
  setCompetitorAdAsset,
  type CompetitorPullRef,
  type Database,
} from "@citeladder/db";
import type { SaveCompetitorImage } from "./competitor-images.ts";

export type CompetitorPullCounts = Readonly<Record<string, number | string>>;

export const NO_PULL_SOURCE = "no competitor ad source is enabled";
export const NO_COMPETITORS = "no competitors";

type PullDeps = {
  readonly db: Database;
  readonly sources: readonly PullSource[];
  readonly saveImage: SaveCompetitorImage;
  readonly logger: Logger;
  readonly now: () => Date;
};

type Tally = {
  readonly saved: number;
  readonly stopped: number;
  readonly images: number;
  readonly skipped: number;
  readonly failed: number;
};

const NOTHING: Tally = { saved: 0, stopped: 0, images: 0, skipped: 0, failed: 0 };

async function saveImages(
  deps: PullDeps,
  input: { readonly clientId: string; readonly ads: readonly { readonly id: string; readonly url: string }[] },
): Promise<number> {
  return input.ads.slice(0, LIMITS.competitorImagesPerPull).reduce<Promise<number>>(
    (previous, ad) =>
      previous.then(async (count) => {
        try {
          const assetRef = await deps.saveImage({ clientId: input.clientId, adId: ad.id, url: ad.url });
          await setCompetitorAdAsset(deps.db, { clientId: input.clientId, adId: ad.id, assetRef });
          return count + 1;
        } catch (error) {
          deps.logger.warn("competitor ad image not saved", {
            clientId: input.clientId,
            adId: ad.id,
            error: String(error),
          });
          return count;
        }
      }),
    Promise.resolve(0),
  );
}

async function pullOne(
  deps: PullDeps,
  input: {
    readonly clientId: string;
    readonly source: PullSource;
    readonly competitor: CompetitorPullRef;
    readonly timeZone: string;
  },
): Promise<Tally> {
  const now = deps.now();
  const window = {
    since: addDays(localDate(now, input.timeZone), -LIMITS.competitorPullDays),
    now,
    timeZone: input.timeZone,
  };
  let result: PullResult;
  try {
    result = await input.source.pull(input.competitor, window);
  } catch (error) {
    deps.logger.warn("competitor ads not pulled", {
      clientId: input.clientId,
      competitorId: input.competitor.id,
      source: input.source.kind,
      error: String(error),
    });
    return { ...NOTHING, failed: 1 };
  }
  if (result.kind === "skipped") return { ...NOTHING, skipped: 1 };
  const pull = await savePulledCompetitorAds(deps.db, {
    clientId: input.clientId,
    competitorId: input.competitor.id,
    source: input.source.kind,
    ads: result.ads,
    coverage: result.coverage,
    at: now,
  });
  const imageUrls = new Map(result.ads.map((ad) => [ad.externalRef, ad.imageUrl]));
  const images = await saveImages(deps, {
    clientId: input.clientId,
    ads: pull.withoutAsset.flatMap(({ id, externalRef }) => {
      const url = imageUrls.get(externalRef) ?? null;
      return url === null ? [] : [{ id, url }];
    }),
  });
  return { ...NOTHING, saved: pull.saved, stopped: pull.stopped, images };
}

export async function pullCompetitorAds(
  deps: PullDeps,
  input: { readonly clientId: string; readonly timeZone: string },
): Promise<CompetitorPullCounts> {
  const enabled = deps.sources.filter((source) => source.state.kind === "enabled");
  if (enabled.length === 0) return { skipped: NO_PULL_SOURCE };
  const competitors = await competitorPullRefs(deps.db, input.clientId);
  if (competitors.length === 0) return { skipped: NO_COMPETITORS };
  const pairs = enabled.flatMap((source) => competitors.map((competitor) => ({ source, competitor })));
  const size = LIMITS.competitorPullConcurrency;
  const chunks = Array.from({ length: Math.ceil(pairs.length / size) }, (_, index) =>
    pairs.slice(index * size, (index + 1) * size),
  );
  const tallies = await chunks.reduce<Promise<Tally[]>>(
    (previous, chunk) =>
      previous.then(async (done) => [
        ...done,
        ...(await Promise.all(chunk.map((pair) => pullOne(deps, { ...input, ...pair })))),
      ]),
    Promise.resolve([]),
  );
  const sum = (key: keyof Tally) => tallies.reduce((total, tally) => total + tally[key], 0);
  if (sum("failed") === pairs.length) throw new Error(`every competitor ad pull failed for ${input.clientId}`);
  return {
    sources: enabled.map((source) => source.kind).join(","),
    competitors: competitors.length,
    ads: sum("saved"),
    stopped: sum("stopped"),
    images: sum("images"),
    skippedCompetitors: sum("skipped"),
    failedPulls: sum("failed"),
  };
}
