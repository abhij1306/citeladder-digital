import { randomUUID } from "node:crypto";
import { AD_QUEUE, AD_SETS_JOB, adSetsResultSchema, LIMITS, type AdSetsPayload } from "@citeladder/core";
import { addAdItems, draftChoices, type AddItemsOutcome } from "@citeladder/db";
import { NextResponse } from "next/server";
import { problem, readJson } from "@/lib/api";
import { actorOf, AD_SETS_WAIT_MS, draftRequest, type DraftScope } from "@/lib/ad-draft-api";
import {
  adSetRows,
  adSheetSchema,
  adSheetTemplate,
  parseAdSheet,
  sheetVisuals,
  type AdSetRows,
  sheetItemId,
  type SheetAd,
  type SheetProblem,
  type SheetResult,
} from "@/lib/ad-sheet";
import { runWaitedJob } from "@/lib/agent-queue";
import { itemMaker } from "@/lib/new-ad-items";

type Route = RouteContext<"/api/c/[client]/ad-drafts/[id]/sheet">;

export async function GET(_request: Request, context: Route) {
  const scoped = await draftRequest(await context.params);
  if (scoped.kind === "denied") return scoped.response;
  const { db, client, draft } = scoped.scope;
  const { campaigns, products } = await draftChoices(db, client.id);
  const url = products.find((product) => product.id === draft.brief.product_id)?.url ?? "";
  return new NextResponse(adSheetTemplate({ draft, campaigns, url }), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${client.id}-ads.csv"`,
      "cache-control": "no-store",
    },
  });
}

type LiveAdSets =
  | { readonly kind: "confirmed"; readonly names: ReadonlyMap<string, string | null> }
  | { readonly kind: "unconfirmed" }
  | { readonly kind: "problems"; readonly problems: readonly SheetProblem[] };

async function askMeta(
  scope: DraftScope,
  input: { readonly adSets: readonly AdSetRows[]; readonly replace: boolean },
): Promise<LiveAdSets> {
  const { adSets, replace } = input;
  const waiting = replace ? [] : scope.draft.items.filter((item) => item.platformAdId === null);
  const data: AdSetsPayload = {
    clientId: scope.client.id,
    ad_sets: adSets.map(({ campaign, ad_set, ads }) => ({
      campaign,
      ad_set,
      ads: ads + waiting.filter((item) => item.adSetRef === ad_set).length,
    })),
  };
  const job = { queue: AD_QUEUE, name: AD_SETS_JOB, data, jobId: `${AD_SETS_JOB}--${randomUUID()}` } as const;
  const answer = await runWaitedJob(process.env, job, AD_SETS_WAIT_MS);
  const result = answer.kind === "finished" ? adSetsResultSchema.safeParse(answer.value).data : undefined;
  if (result?.kind !== "checked") return { kind: "unconfirmed" };
  const rows = new Map(adSets.map((adSet) => [adSet.ad_set, adSet.row]));
  const problems = result.ad_sets.flatMap(({ ad_set, problem: found }) => {
    const row = rows.get(ad_set) ?? null;
    return found === null ? [] : [{ row, message: `Row ${row ?? ""}: ${found}.` }];
  });
  return problems.length > 0
    ? { kind: "problems", problems: problems.slice(0, LIMITS.adSheetErrorsShown) }
    : { kind: "confirmed", names: new Map(result.ad_sets.map((adSet) => [adSet.ad_set, adSet.name])) };
}

const NOT_ADDED: Readonly<Record<Exclude<AddItemsOutcome, "added">, string>> = {
  not_found: "This draft was not found. Reload the page.",
  asset_not_ready: "A visual in the sheet is no longer accepted. Reload the page and check the visuals.",
  full: `A draft holds at most ${LIMITS.adDraftItems} ads, counting the ones already in it.`,
  ad_set_full: `An ad set holds at most ${LIMITS.metaAdsPerAdSet} ads, counting the ones already in this draft.`,
  sent_before: "This draft was sent for approval, so its ads cannot be changed. Start a new draft.",
};

const rejected = (problems: readonly SheetProblem[]): SheetResult => ({ kind: "rejected", problems: [...problems] });

type IdentifiedAd = SheetAd & { readonly id: string };

async function addSheet(
  scope: DraftScope,
  input: { readonly ads: readonly IdentifiedAd[]; readonly replace: boolean; readonly live: LiveAdSets },
): Promise<SheetResult> {
  const { live } = input;
  if (live.kind === "problems") return rejected(live.problems);
  const { make } = await itemMaker(scope);
  const items = input.ads.map((ad) =>
    make({ ...ad, adSetName: live.kind === "confirmed" ? (live.names.get(ad.adSetRef) ?? null) : null }),
  );
  const ready = items.filter((item) => item !== null);
  const long = input.ads.filter((_, index) => items[index] === null);
  if (long.length > 0) {
    return rejected(long.map(({ row }) => ({ row, message: `Row ${row}: url is too long once UTM tags are added.` })));
  }
  const outcome = await addAdItems(scope.db, {
    clientId: scope.client.id,
    draftId: scope.draft.id,
    actor: actorOf(scope),
    items: ready,
    replace: input.replace,
  });
  if (outcome !== "added") return rejected([{ row: null, message: NOT_ADDED[outcome] }]);
  return {
    kind: "added",
    ads: ready.length,
    ad_sets: adSetRows(input.ads).length,
    confirmed: live.kind === "confirmed",
  };
}

export async function POST(request: Request, context: Route) {
  const scoped = await draftRequest(await context.params);
  if (scoped.kind === "denied") return scoped.response;
  const body = await readJson(request, adSheetSchema);
  if (body.kind === "denied") return body.response;
  const { scope } = scoped;
  if (body.data.replace && scope.draft.launchActionId !== null) return problem("conflict");
  const { campaigns } = await draftChoices(scope.db, scope.client.id);
  const sheet = parseAdSheet(body.data.csv, { campaigns, visuals: sheetVisuals(scope.draft.assets) });
  if (sheet.kind === "rejected") return NextResponse.json({ result: rejected(sheet.problems) });
  const { csv, import_id, replace } = body.data;
  const ads = sheet.ads.map((ad) => ({ ...ad, id: sheetItemId({ importId: import_id, csv, row: ad.row }) }));
  const adSets = adSetRows(ads);
  const added = scope.draft.items.filter((item) => ads.some((ad) => ad.id === item.id));
  if (added.length === ads.length) {
    const confirmed = added.every((item) => item.adSetName !== null);
    const result: SheetResult = { kind: "added", ads: ads.length, ad_sets: adSets.length, confirmed };
    return NextResponse.json({ result });
  }
  const live = await askMeta(scope, { adSets, replace });
  const result = await addSheet(scope, { ads, replace, live });
  return NextResponse.json({ result });
}
