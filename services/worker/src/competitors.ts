import type { AdTagger } from "@citeladder/agent-runtime";
import type { Logger, TagCompetitorAdPayload } from "@citeladder/core";
import { competitorAdForTagging, saveCompetitorAdTags, untaggedCompetitorAds, type Database } from "@citeladder/db";

export async function tagCompetitorAd(
  deps: { readonly db: Database; readonly tagger: AdTagger },
  job: TagCompetitorAdPayload,
): Promise<Readonly<Record<string, number | string>>> {
  const ad = await competitorAdForTagging(deps.db, job);
  if (ad === null) return { skipped: "ad missing or already tagged" };
  if (ad.copyText === null) return { skipped: "no copy text to tag" };
  const tags = await deps.tagger.tag({ copyText: ad.copyText, format: ad.format });
  await saveCompetitorAdTags(deps.db, { ...job, tags });
  return { tagged: deps.tagger.kind, angles: tags.angles.length };
}

export async function tagUntaggedCompetitorAdsInTurn(
  deps: { readonly db: Database; readonly tagger: AdTagger; readonly logger: Logger },
  clientId: string,
): Promise<number> {
  const ids = await untaggedCompetitorAds(deps.db, clientId);
  return ids.reduce<Promise<number>>(
    (previous, adId) =>
      previous.then(async (tagged) => {
        try {
          const result = await tagCompetitorAd(deps, { clientId, adId });
          return "tagged" in result ? tagged + 1 : tagged;
        } catch (error) {
          deps.logger.warn("competitor ad not tagged", { clientId, adId, error: String(error) });
          return tagged;
        }
      }),
    Promise.resolve(0),
  );
}
