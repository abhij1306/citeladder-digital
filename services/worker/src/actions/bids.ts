import {
  applyBids,
  bidPlanSchema,
  planBids,
  type AmazonAdsConfig,
  type BidPlan,
} from "@citeladder/adapters/amazon-ads";
import type { WriteResult } from "@citeladder/adapters/kit";
import type { Database } from "@citeladder/db";
import { z } from "zod";
import { addNote, latestEvents, type ActionRef } from "./store.ts";

export const BIDS_PLANNED_NOTE = "bids_planned";
const bidsPlannedSchema = z.object({ kind: z.literal(BIDS_PLANNED_NOTE), plan: bidPlanSchema });

async function firstBidPlan(db: Database, ref: ActionRef): Promise<BidPlan | null> {
  const notes = await latestEvents(db, { ...ref, type: "note" });
  const plans = notes.flatMap((note) => {
    const parsed = bidsPlannedSchema.safeParse(note.payload);
    return parsed.success ? [parsed.data.plan] : [];
  });
  return plans.at(-1) ?? null;
}

function planText(plan: BidPlan): string {
  return `New bids worked out for ${plan.keywords.length} keywords and ${plan.targets.length} targets`;
}

export async function changeBidsOnce(
  scope: { readonly db: Database; readonly ref: ActionRef; readonly now: () => Date },
  input: {
    readonly amazon: AmazonAdsConfig;
    readonly campaignId: string;
    readonly changePct: number;
    readonly idempotencyKey: string;
  },
): Promise<WriteResult> {
  const { db, ref } = scope;
  const { amazon, campaignId, changePct, idempotencyKey } = input;
  const stored = await firstBidPlan(db, ref);
  if (stored !== null) return applyBids(amazon, { plan: stored, idempotencyKey });
  const planning = await planBids(amazon, { campaignId, changePct });
  if (planning.kind !== "planned") return planning;
  await addNote(db, ref, {
    payload: { kind: BIDS_PLANNED_NOTE, note: planText(planning.plan), plan: planning.plan },
    at: scope.now(),
  });
  const plan = (await firstBidPlan(db, ref)) ?? planning.plan;
  return applyBids(amazon, { plan, idempotencyKey });
}
