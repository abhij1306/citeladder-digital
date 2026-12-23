import {
  addDays,
  changeableFrom,
  LIMITS,
  UPLOADABLE_STATUSES,
  type BookingTerms,
  type CreatorCampaignKind,
  type CreatorPayment,
  type CreatorPlatform,
  type DeliverableChange,
  type DeliverableKind,
  type DeliverableStatus,
  type NewCreator,
  type NewCreatorCampaign,
  type NewDeliverable,
  type UsageRights,
} from "@citeladder/core";
import { and, asc, desc, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { Actor } from "./ad-drafts.ts";
import type { Database } from "./connection.ts";
import { launchedAds, storedRights, type LiveAd } from "./creator-ads.ts";
import { creatorBookings, creatorCampaigns, creatorDeliverables, creators } from "./creator-schema.ts";
import { pgErrorCode, pgErrorConstraint } from "./errors.ts";
import { cleanObject } from "./insights.ts";
import { auditLog, clients } from "./schema.ts";
import type { SecretBox } from "./sealing.ts";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Scope = { readonly clientId: string; readonly actor: Actor };

export type Saved =
  | { readonly kind: "saved"; readonly id: string }
  | { readonly kind: "not_found" }
  | { readonly kind: "duplicate"; readonly constraint: string | undefined }
  | { readonly kind: "full"; readonly limit: number };

const UNIQUE_VIOLATION = "23505";
const FOREIGN_KEY_VIOLATION = "23503";

class FullListError extends Error {
  readonly limit: number;

  constructor(limit: number) {
    super(`the list already holds ${limit} rows`);
    this.name = "FullListError";
    this.limit = limit;
  }
}

type ClientList = typeof creators | typeof creatorCampaigns | typeof creatorBookings | typeof creatorDeliverables;

async function keepWhole(tx: Tx, list: ClientList, at: { readonly clientId: string; readonly limit: number }) {
  await tx.select({ id: clients.id }).from(clients).where(eq(clients.id, at.clientId)).for("no key update");
  const rows = await tx.$count(list, eq(list.clientId, at.clientId));
  if (rows >= at.limit) throw new FullListError(at.limit);
}

async function saving(write: Promise<string | null>): Promise<Saved> {
  try {
    const id = await write;
    return id === null ? { kind: "not_found" } : { kind: "saved", id };
  } catch (error) {
    if (error instanceof FullListError) return { kind: "full", limit: error.limit };
    const code = pgErrorCode(error);
    if (code === UNIQUE_VIOLATION) return { kind: "duplicate", constraint: pgErrorConstraint(error) };
    if (code === FOREIGN_KEY_VIOLATION) return { kind: "not_found" };
    throw error;
  }
}

type AuditRow = { readonly verb: string; readonly id: string; readonly payload?: Readonly<Record<string, unknown>> };

async function record(tx: Tx, scope: Scope, entry: AuditRow): Promise<string> {
  await tx.insert(auditLog).values({
    actor: scope.actor.email,
    verb: entry.verb,
    target: `${entry.verb.split(".")[0] ?? ""}:${scope.clientId}:${entry.id}`,
    payload: entry.payload ?? {},
  });
  return entry.id;
}

export function createCreator(db: Database, input: Scope & { readonly creator: NewCreator }): Promise<Saved> {
  return saving(
    db.transaction(async (tx) => {
      await keepWhole(tx, creators, { clientId: input.clientId, limit: LIMITS.creatorRows });
      const [row] = await tx
        .insert(creators)
        .values({ ...input.creator, clientId: input.clientId, createdBy: input.actor.id })
        .returning({ id: creators.id });
      return row === undefined ? null : record(tx, input, { verb: "creator.create", id: row.id });
    }),
  );
}

export function sealedContactName(creator: { readonly clientId: string; readonly creatorId: string }): string {
  return `creator-contact:${creator.clientId}:${creator.creatorId}`;
}

export function setCreatorContact(
  db: Database,
  input: Scope & { readonly creatorId: string; readonly box: SecretBox; readonly contact: string | null },
): Promise<Saved> {
  const sealed = input.contact === null ? null : input.box.seal(sealedContactName(input), input.contact);
  return saving(
    db.transaction(async (tx) => {
      const [row] = await tx
        .update(creators)
        .set({ contactSealed: sealed })
        .where(
          and(eq(creators.clientId, input.clientId), eq(creators.id, input.creatorId), isNull(creators.archivedAt)),
        )
        .returning({ id: creators.id });
      const verb = sealed === null ? "creator.contact_erase" : "creator.contact_set";
      return row === undefined ? null : record(tx, input, { verb, id: row.id });
    }),
  );
}

export function revealCreatorContact(
  db: Database,
  input: Scope & { readonly creatorId: string; readonly box: SecretBox },
): Promise<string | null> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ sealed: creators.contactSealed })
      .from(creators)
      .where(and(eq(creators.clientId, input.clientId), eq(creators.id, input.creatorId)));
    if (row === undefined || row.sealed === null) return null;
    const contact = input.box.open(sealedContactName(input), row.sealed);
    await record(tx, input, { verb: "creator.contact_view", id: input.creatorId });
    return contact;
  });
}

export function archiveCreator(db: Database, input: Scope & { readonly creatorId: string }): Promise<Saved> {
  return saving(
    db.transaction(async (tx) => {
      const [row] = await tx
        .update(creators)
        .set({ archivedAt: sql`now()`, contactSealed: null })
        .where(
          and(eq(creators.clientId, input.clientId), eq(creators.id, input.creatorId), isNull(creators.archivedAt)),
        )
        .returning({ id: creators.id });
      return row === undefined ? null : record(tx, input, { verb: "creator.archive", id: row.id });
    }),
  );
}

export function createCreatorCampaign(
  db: Database,
  input: Scope & { readonly campaign: NewCreatorCampaign },
): Promise<Saved> {
  const { campaign } = input;
  return saving(
    db.transaction(async (tx) => {
      await keepWhole(tx, creatorCampaigns, { clientId: input.clientId, limit: LIMITS.creatorRows });
      const [row] = await tx
        .insert(creatorCampaigns)
        .values({
          clientId: input.clientId,
          name: campaign.name,
          kind: campaign.kind,
          brief: campaign.brief,
          productId: campaign.product_id,
          startsOn: campaign.starts_on,
          endsOn: campaign.ends_on,
          createdBy: input.actor.id,
        })
        .returning({ id: creatorCampaigns.id });
      return row === undefined ? null : record(tx, input, { verb: "creator_campaign.create", id: row.id });
    }),
  );
}

function termValues(terms: BookingTerms) {
  return {
    feePaise: terms.fee_paise,
    productCostPaise: terms.product_cost_paise,
    couponCode: terms.coupon_code,
    payment: terms.payment,
  };
}

export function bookCreator(
  db: Database,
  input: Scope & { readonly campaignId: string; readonly creatorId: string; readonly terms: BookingTerms },
): Promise<Saved> {
  return saving(
    db.transaction(async (tx) => {
      await keepWhole(tx, creatorBookings, { clientId: input.clientId, limit: LIMITS.creatorDeliverableRows });
      const [active] = await tx
        .select({ id: creators.id })
        .from(creators)
        .where(
          and(eq(creators.clientId, input.clientId), eq(creators.id, input.creatorId), isNull(creators.archivedAt)),
        )
        .for("share");
      if (active === undefined) return null;
      const [row] = await tx
        .insert(creatorBookings)
        .values({
          clientId: input.clientId,
          campaignId: input.campaignId,
          creatorId: input.creatorId,
          ...termValues(input.terms),
        })
        .returning({ id: creatorBookings.id });
      return row === undefined
        ? null
        : record(tx, input, { verb: "creator_booking.create", id: row.id, payload: input.terms });
    }),
  );
}

export function changeBooking(
  db: Database,
  input: Scope & { readonly bookingId: string; readonly terms: BookingTerms },
): Promise<Saved> {
  return saving(
    db.transaction(async (tx) => {
      const [row] = await tx
        .update(creatorBookings)
        .set(termValues(input.terms))
        .where(and(eq(creatorBookings.clientId, input.clientId), eq(creatorBookings.id, input.bookingId)))
        .returning({ id: creatorBookings.id });
      return row === undefined
        ? null
        : record(tx, input, { verb: "creator_booking.change", id: row.id, payload: input.terms });
    }),
  );
}

export function addDeliverable(
  db: Database,
  input: Scope & { readonly bookingId: string; readonly deliverable: NewDeliverable },
): Promise<Saved> {
  return saving(
    db.transaction(async (tx) => {
      await keepWhole(tx, creatorDeliverables, { clientId: input.clientId, limit: LIMITS.creatorDeliverableRows });
      const [row] = await tx
        .insert(creatorDeliverables)
        .values({
          clientId: input.clientId,
          bookingId: input.bookingId,
          kind: input.deliverable.kind,
          dueOn: input.deliverable.due_on,
        })
        .returning({ id: creatorDeliverables.id });
      return row === undefined
        ? null
        : record(tx, input, { verb: "creator_deliverable.create", id: row.id, payload: input.deliverable });
    }),
  );
}

function rightsValues(rights: UsageRights) {
  return rights.kind === "none"
    ? { rightsKind: rights.kind, rightsStartsOn: null, rightsEndsOn: null, rightsProof: null }
    : {
        rightsKind: rights.kind,
        rightsStartsOn: rights.starts_on,
        rightsEndsOn: rights.ends_on,
        rightsProof: rights.proof,
      };
}

function changeValues(change: DeliverableChange, actor: Actor) {
  switch (change.kind) {
    case "submit_link":
      return { status: "submitted" as const, postUrl: change.post_url, feedback: null };
    case "approve":
      return { status: "approved" as const, approvedBy: actor.id, approvedAt: sql`now()` };
    case "request_changes":
      return { status: "changes_requested" as const, feedback: change.feedback };
    case "post":
      return { status: "posted" as const, postUrl: change.post_url, postedOn: change.posted_on };
    case "rights":
      return rightsValues(change.rights);
    default: {
      const unreachable: never = change;
      return unreachable;
    }
  }
}

type DeliverableScope = Scope & { readonly deliverableId: string };
type DeliverableValues = Parameters<ReturnType<Tx["update"]>["set"]>[0];

function moveDeliverable(
  db: Database,
  input: DeliverableScope,
  move: {
    readonly from: readonly DeliverableStatus[];
    readonly seen?: SQL;
    readonly values: DeliverableValues;
    readonly verb: string;
    readonly payload: Readonly<Record<string, unknown>>;
  },
): Promise<Saved> {
  return saving(
    db.transaction(async (tx) => {
      const [row] = await tx
        .update(creatorDeliverables)
        .set(move.values)
        .where(
          and(
            eq(creatorDeliverables.clientId, input.clientId),
            eq(creatorDeliverables.id, input.deliverableId),
            inArray(creatorDeliverables.status, [...move.from]),
            move.seen,
          ),
        )
        .returning({ id: creatorDeliverables.id });
      return row === undefined ? null : record(tx, input, { verb: move.verb, id: row.id, payload: move.payload });
    }),
  );
}

function sameContent(seen: Extract<DeliverableChange, { kind: "approve" }>["seen"]): SQL {
  return sql`${creatorDeliverables.assetRef} is not distinct from ${seen.asset_ref}
    and ${creatorDeliverables.postUrl} is not distinct from ${seen.post_url}`;
}

export function changeDeliverable(
  db: Database,
  input: DeliverableScope & { readonly change: DeliverableChange },
): Promise<Saved> {
  const { change } = input;
  return moveDeliverable(db, input, {
    from: changeableFrom(change.kind),
    ...(change.kind === "approve" ? { seen: sameContent(change.seen) } : {}),
    values: changeValues(input.change, input.actor),
    verb: `creator_deliverable.${input.change.kind}`,
    payload: input.change,
  });
}

export function submitDeliverableFile(
  db: Database,
  input: DeliverableScope & { readonly assetRef: string },
): Promise<Saved> {
  return moveDeliverable(db, input, {
    from: UPLOADABLE_STATUSES,
    values: { status: "submitted", assetRef: input.assetRef, feedback: null },
    verb: "creator_deliverable.upload",
    payload: { asset_ref: input.assetRef },
  });
}

export async function takesFile(
  db: Database,
  input: { readonly clientId: string; readonly deliverableId: string },
): Promise<boolean> {
  const rows = await db.$count(
    creatorDeliverables,
    and(
      eq(creatorDeliverables.clientId, input.clientId),
      eq(creatorDeliverables.id, input.deliverableId),
      inArray(creatorDeliverables.status, [...UPLOADABLE_STATUSES]),
    ),
  );
  return rows === 1;
}

export async function deliverableAssetRef(
  db: Database,
  input: { readonly clientId: string; readonly deliverableId: string },
): Promise<string | null> {
  const [row] = await db
    .select({ ref: creatorDeliverables.assetRef })
    .from(creatorDeliverables)
    .where(and(eq(creatorDeliverables.clientId, input.clientId), eq(creatorDeliverables.id, input.deliverableId)));
  return row?.ref ?? null;
}

export type CodeSales = {
  readonly orders: number;
  readonly revenuePaise: number;
  readonly alsoMatched: number;
};

export type BookingSales =
  | { readonly kind: "no_orders_synced" }
  | {
      readonly kind: "measured";
      readonly byBooking: ReadonlyMap<string, CodeSales>;
      readonly campaignCodes: ReadonlyMap<string, string>;
    };

const count = z.coerce.number().int();
const syncedSchema = z.object({ synced: z.boolean() });
const salesSchema = z.object({ booking_id: z.string(), orders: count, revenue_paise: count, also_matched: count });
const sharedSchema = z.object({ code: z.string(), name: z.string() });

export type SalesScope = { readonly clientId: string; readonly timeZone: string; readonly today: string };

export async function creatorSales(db: Database, scope: SalesScope): Promise<BookingSales> {
  const orders = cleanObject(scope.clientId, "orders");
  const [row] = await db.execute(sql`select exists (select 1 from ${orders} where channel = 'shopify') as synced`);
  if (!syncedSchema.parse(row).synced) return { kind: "no_orders_synced" };
  const codes = sql`
    select b.id, b.coupon_code, c.starts_on
    from ${creatorBookings} b
    join ${creatorCampaigns} c on c.client_id = b.client_id and c.id = b.campaign_id
    where b.client_id = ${scope.clientId} and b.coupon_code is not null and c.starts_on <= ${scope.today}::date`;
  const [sales, shared] = await Promise.all([
    db.execute(sql`
      with codes as materialized (${codes}),
      used as (
        select distinct on (p.order_id) p.order_id, p.total_paise, codes.id as booking_id
        from ${cleanObject(scope.clientId, "period_orders")}(
          (select min(starts_on) from codes), ${addDays(scope.today, 1)}::date, ${scope.timeZone}
        ) p
        join ${orders} o on o.order_id = p.order_id
        cross join lateral unnest(o.discount_codes) with ordinality as entered (code, position)
        join codes on codes.coupon_code = upper(btrim(entered.code))
          and p.created_at >= (codes.starts_on::timestamp at time zone ${scope.timeZone})
        order by p.order_id, entered.position
      )
      select used.booking_id, count(*) as orders, sum(used.total_paise) as revenue_paise,
        count(*) filter (where a.method in ('coupon', 'utm')) as also_matched
      from used
      left join ${cleanObject(scope.clientId, "order_attribution")} a on a.order_id = used.order_id
      group by used.booking_id`),
    db.execute(sql`
      select b.coupon_code as code, min(k.name) as name
      from ${creatorBookings} b
      join ${cleanObject(scope.clientId, "campaigns")} k on upper(btrim(k.coupon_code)) = b.coupon_code
      where b.client_id = ${scope.clientId}
      group by b.coupon_code`),
  ]);
  return {
    kind: "measured",
    byBooking: new Map(
      sales.map((value) => {
        const parsed = salesSchema.parse(value);
        return [
          parsed.booking_id,
          { orders: parsed.orders, revenuePaise: parsed.revenue_paise, alsoMatched: parsed.also_matched },
        ];
      }),
    ),
    campaignCodes: new Map(
      shared.map((value) => {
        const parsed = sharedSchema.parse(value);
        return [parsed.code, parsed.name];
      }),
    ),
  };
}

export type CreatorRow = {
  readonly id: string;
  readonly name: string;
  readonly platform: CreatorPlatform;
  readonly handle: string;
  readonly followers: number | null;
  readonly niche: string | null;
  readonly hasContact: boolean;
  readonly archived: boolean;
};

export type CreatorCampaignRow = {
  readonly id: string;
  readonly name: string;
  readonly kind: CreatorCampaignKind;
  readonly brief: string;
  readonly productId: string | null;
  readonly startsOn: string;
  readonly endsOn: string;
};

export type BookingRow = {
  readonly id: string;
  readonly campaignId: string;
  readonly creatorId: string;
  readonly feePaise: number;
  readonly productCostPaise: number;
  readonly couponCode: string | null;
  readonly payment: CreatorPayment;
};

export type DeliverableRow = {
  readonly id: string;
  readonly bookingId: string;
  readonly kind: DeliverableKind;
  readonly dueOn: string;
  readonly status: DeliverableStatus;
  readonly postUrl: string | null;
  readonly postedOn: string | null;
  readonly assetRef: string | null;
  readonly feedback: string | null;
  readonly rights: UsageRights;
  readonly liveAds: readonly LiveAd[];
};

export type CreatorBoard = {
  readonly creators: readonly CreatorRow[];
  readonly campaigns: readonly CreatorCampaignRow[];
  readonly bookings: readonly BookingRow[];
  readonly deliverables: readonly DeliverableRow[];
  readonly sales: BookingSales;
};

export async function creatorBoard(db: Database, scope: SalesScope): Promise<CreatorBoard> {
  const [people, campaigns, bookings, deliverables, sales, live] = await Promise.all([
    db
      .select()
      .from(creators)
      .where(eq(creators.clientId, scope.clientId))
      .orderBy(asc(creators.name), asc(creators.id))
      .limit(LIMITS.creatorRows),
    db
      .select()
      .from(creatorCampaigns)
      .where(eq(creatorCampaigns.clientId, scope.clientId))
      .orderBy(desc(creatorCampaigns.startsOn), asc(creatorCampaigns.name))
      .limit(LIMITS.creatorRows),
    db
      .select()
      .from(creatorBookings)
      .where(eq(creatorBookings.clientId, scope.clientId))
      .orderBy(desc(creatorBookings.createdAt), asc(creatorBookings.id))
      .limit(LIMITS.creatorDeliverableRows),
    db
      .select()
      .from(creatorDeliverables)
      .where(eq(creatorDeliverables.clientId, scope.clientId))
      .orderBy(desc(creatorDeliverables.dueOn), asc(creatorDeliverables.id))
      .limit(LIMITS.creatorDeliverableRows),
    creatorSales(db, scope),
    launchedAds(db, scope.clientId),
  ]);
  return {
    creators: people.map((row) => ({
      id: row.id,
      name: row.name,
      platform: row.platform,
      handle: row.handle,
      followers: row.followers,
      niche: row.niche,
      hasContact: row.contactSealed !== null,
      archived: row.archivedAt !== null,
    })),
    campaigns: campaigns.map((row) => ({
      id: row.id,
      name: row.name,
      kind: row.kind,
      brief: row.brief,
      productId: row.productId,
      startsOn: row.startsOn,
      endsOn: row.endsOn,
    })),
    bookings: bookings.map((row) => ({
      id: row.id,
      campaignId: row.campaignId,
      creatorId: row.creatorId,
      feePaise: row.feePaise,
      productCostPaise: row.productCostPaise,
      couponCode: row.couponCode,
      payment: row.payment,
    })),
    deliverables: deliverables.map((row) => ({
      id: row.id,
      bookingId: row.bookingId,
      kind: row.kind,
      dueOn: row.dueOn,
      status: row.status,
      postUrl: row.postUrl,
      postedOn: row.postedOn,
      assetRef: row.assetRef,
      feedback: row.feedback,
      rights: storedRights(row),
      liveAds: live.get(row.id) ?? [],
    })),
    sales,
  };
}
