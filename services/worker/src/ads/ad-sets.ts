import { checkAdSet, type AdSetAnswer } from "@citeladder/adapters/meta-ads";
import { LIMITS, type AdSetsPayload, type AdSetsResult } from "@citeladder/core";
import { metaId } from "../actions/plan.ts";
import type { AdJobDeps } from "./jobs.ts";

function shownName(name: string | null): string | null {
  const text = name?.trim().slice(0, LIMITS.adSetNameChars) ?? "";
  return text === "" ? null : text;
}

export async function runAdSetsCheck(
  deps: Pick<AdJobDeps, "meta" | "logger">,
  payload: AdSetsPayload,
): Promise<AdSetsResult> {
  const meta = deps.meta(payload.clientId);
  if (meta.kind !== "ok") return { kind: "unavailable", reason: "Meta is not connected for this client" };
  const answers: AdSetAnswer[] = [];
  const found = () =>
    answers.map(({ adSetId, name, problem }) => ({ ad_set: `meta:${adSetId}`, name: shownName(name), problem }));
  try {
    for (const { campaign, ad_set, ads } of payload.ad_sets) {
      const campaignId = metaId(campaign);
      const adSetId = metaId(ad_set);
      if (campaignId === null || adSetId === null) continue;
      answers.push(await checkAdSet(meta.value, { campaignId, adSetId, ads }));
    }
    return { kind: "checked", ad_sets: found() };
  } catch (error) {
    deps.logger.warn("ad sets not checked", { client: payload.clientId, error: String(error) });
    const problems = found().filter((adSet) => adSet.problem !== null);
    return problems.length > 0
      ? { kind: "checked", ad_sets: problems }
      : { kind: "unavailable", reason: "Meta did not answer" };
  }
}
