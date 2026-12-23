import {
  adRights,
  formatLocalDate,
  localDateSchema,
  usageRightsSchema,
  type AdRights,
  type UsageRights,
} from "@citeladder/core";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { AdAssetRow, AdDraftDetail, DraftScope } from "./ad-drafts.ts";
import type { Database } from "./connection.ts";
import { creatorAdAssets, creatorBookings, creatorDeliverables, creators } from "./creator-schema.ts";
import { adAssets, adDraftItems, clients } from "./schema.ts";

type Reader = Pick<Database, "select">;

const clientToday = sql<string>`(now() at time zone ${clients.timezone})::date::text`;

export function storedRights(row: typeof creatorDeliverables.$inferSelect): UsageRights {
  return usageRightsSchema.parse(
    row.rightsKind === "none"
      ? { kind: "none" }
      : { kind: row.rightsKind, starts_on: row.rightsStartsOn, ends_on: row.rightsEndsOn, proof: row.rightsProof },
  );
}

export function rightsRefusal(ads: AdRights): string | null {
  switch (ads.kind) {
    case "allowed":
      return null;
    case "not_granted":
      return "The creator has not allowed this content in paid ads.";
    case "not_started":
      return `The creator allows this content in ads only from ${formatLocalDate(ads.startsOn)}.`;
    case "expired":
      return `The creator's ad rights for this content ended ${formatLocalDate(ads.endedOn)}.`;
    default: {
      const unreachable: never = ads;
      return unreachable;
    }
  }
}

export async function creatorRightsProblem(
  db: Reader,
  input: { readonly clientId: string; readonly assetIds: readonly string[] },
): Promise<string | null> {
  if (input.assetIds.length === 0) return null;
  const rows = await db
    .select({ deliverable: creatorDeliverables, today: clientToday })
    .from(creatorAdAssets)
    .innerJoin(
      creatorDeliverables,
      and(
        eq(creatorDeliverables.clientId, creatorAdAssets.clientId),
        eq(creatorDeliverables.id, creatorAdAssets.deliverableId),
      ),
    )
    .innerJoin(clients, eq(clients.id, creatorAdAssets.clientId))
    .where(and(eq(creatorAdAssets.clientId, input.clientId), inArray(creatorAdAssets.assetId, [...input.assetIds])));
  const refusals = rows.flatMap(
    (row) => rightsRefusal(adRights(storedRights(row.deliverable), localDateSchema.parse(row.today))) ?? [],
  );
  return refusals[0] ?? null;
}

export type DeliverableForAds =
  | { readonly kind: "ready"; readonly assetRef: string }
  | { readonly kind: "refused"; readonly reason: string }
  | { readonly kind: "not_found" };

export async function deliverableForAds(
  db: Database,
  input: { readonly clientId: string; readonly deliverableId: string },
): Promise<DeliverableForAds> {
  const [row] = await db
    .select({ deliverable: creatorDeliverables, today: clientToday })
    .from(creatorDeliverables)
    .innerJoin(clients, eq(clients.id, creatorDeliverables.clientId))
    .where(and(eq(creatorDeliverables.clientId, input.clientId), eq(creatorDeliverables.id, input.deliverableId)));
  if (row === undefined) return { kind: "not_found" };
  const { deliverable } = row;
  if (deliverable.status !== "approved" && deliverable.status !== "posted") {
    return { kind: "refused", reason: "Approve this content before using it in an ad." };
  }
  if (deliverable.assetRef === null) {
    return { kind: "refused", reason: "Only an uploaded file can be used in an ad. This content is only a link." };
  }
  const reason = rightsRefusal(adRights(storedRights(deliverable), localDateSchema.parse(row.today)));
  return reason === null ? { kind: "ready", assetRef: deliverable.assetRef } : { kind: "refused", reason };
}

const START_PICTURE = /\.(?:png|jpe?g|webp)$/;

export function startPictures(
  draft: Pick<AdDraftDetail, "assets">,
  creatorContent: ReadonlyMap<string, CreatorVisual>,
): readonly AdAssetRow[] {
  return draft.assets.filter(
    (asset) =>
      asset.accepted && !asset.discarded && START_PICTURE.test(asset.storageRef) && !creatorContent.has(asset.id),
  );
}

export type CreatorVisual = { readonly creator: string; readonly rights: AdRights };

export async function creatorVisuals(db: Database, scope: DraftScope): Promise<ReadonlyMap<string, CreatorVisual>> {
  const rows = await db
    .select({
      assetId: creatorAdAssets.assetId,
      creator: creators.name,
      deliverable: creatorDeliverables,
      today: clientToday,
    })
    .from(creatorAdAssets)
    .innerJoin(adAssets, and(eq(adAssets.clientId, creatorAdAssets.clientId), eq(adAssets.id, creatorAdAssets.assetId)))
    .innerJoin(
      creatorDeliverables,
      and(
        eq(creatorDeliverables.clientId, creatorAdAssets.clientId),
        eq(creatorDeliverables.id, creatorAdAssets.deliverableId),
      ),
    )
    .innerJoin(
      creatorBookings,
      and(
        eq(creatorBookings.clientId, creatorDeliverables.clientId),
        eq(creatorBookings.id, creatorDeliverables.bookingId),
      ),
    )
    .innerJoin(
      creators,
      and(eq(creators.clientId, creatorBookings.clientId), eq(creators.id, creatorBookings.creatorId)),
    )
    .innerJoin(clients, eq(clients.id, creatorAdAssets.clientId))
    .where(and(eq(creatorAdAssets.clientId, scope.clientId), eq(adAssets.draftId, scope.draftId)));
  return new Map(
    rows.map((row) => [
      row.assetId,
      { creator: row.creator, rights: adRights(storedRights(row.deliverable), localDateSchema.parse(row.today)) },
    ]),
  );
}

export type LiveAd = { readonly itemId: string; readonly draftId: string; readonly headline: string };

export async function launchedAds(db: Database, clientId: string): Promise<ReadonlyMap<string, readonly LiveAd[]>> {
  const rows = await db
    .select({
      deliverableId: creatorAdAssets.deliverableId,
      itemId: adDraftItems.id,
      draftId: adDraftItems.draftId,
      headline: adDraftItems.headline,
    })
    .from(creatorAdAssets)
    .innerJoin(
      adDraftItems,
      and(eq(adDraftItems.clientId, creatorAdAssets.clientId), eq(adDraftItems.assetId, creatorAdAssets.assetId)),
    )
    .where(and(eq(creatorAdAssets.clientId, clientId), eq(adDraftItems.adStatus, "active")))
    .orderBy(asc(adDraftItems.createdAt), asc(adDraftItems.id));
  const live = new Map<string, readonly LiveAd[]>();
  for (const { deliverableId, ...ad } of rows) live.set(deliverableId, [...(live.get(deliverableId) ?? []), ad]);
  return live;
}
