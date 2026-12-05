import type { PullResult, PullSource } from "@citeladder/adapters/competitor-ads";
import { addDays, LIMITS, localDate, type Logger } from "@citeladder/core";
import { competitorPullRefs, savePulledCompetitorAds, type CompetitorPullRef, type Database } from "@citeladder/db";

export type CompetitorPullCounts = Readonly<Record<string, number | string>>;

export const NO_PULL_SOURCE = "no competitor ad source is enabled";
export const NO_COMPETITORS = "no competitors";

type PullDeps = {
  readonly db: Database;
  readonly sources: readonly PullSource[];
  readonly logger: Logger;
  readonly now: () => Date;
};

type Tally = { readonly saved: number; readonly skipped: number; readonly failed: number };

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
    return { saved: 0, skipped: 0, failed: 1 };
  }
  if (result.kind === "skipped") return { saved: 0, skipped: 1, failed: 0 };
  const saved = await savePulledCompetitorAds(deps.db, {
    clientId: input.clientId,
    competitorId: input.competitor.id,
    source: input.source.kind,
    ads: result.ads,
    at: now,
  });
  return { saved, skipped: 0, failed: 0 };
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
    skippedCompetitors: sum("skipped"),
    failedPulls: sum("failed"),
  };
}
