import { checkAdSetsInOrder } from "@citeladder/adapters/meta-ads";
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
  const asks = payload.ad_sets.flatMap((ask) => {
    const campaignId = metaId(ask.campaign);
    const adSetId = metaId(ask.ad_set);
    return campaignId === null || adSetId === null ? [] : [{ campaignId, adSetId, ads: ask.ads }];
  });
  try {
    const answers = await checkAdSetsInOrder(meta.value, asks);
    return {
      kind: "checked",
      ad_sets: answers.map(({ adSetId, name, problem }) => ({
        ad_set: `meta:${adSetId}`,
        name: shownName(name),
        problem,
      })),
    };
  } catch (error) {
    deps.logger.warn("ad sets not checked", { client: payload.clientId, error: String(error) });
    return { kind: "unavailable", reason: "Meta did not answer" };
  }
}
