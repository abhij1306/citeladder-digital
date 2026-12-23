import { creatorAssetKey, type AssetStore } from "@citeladder/adapters/asset-store";
import {
  addDays,
  DEFAULT_TIMEZONE,
  DEMO_DATA_END,
  localDate,
  type BookingTerms,
  type CreatorPlatform,
  type DeliverableKind,
  type UsageRights,
} from "@citeladder/core";
import { cleanObject, creatorSchema, schema, type Database } from "@citeladder/db";
import { solidPng } from "@citeladder/mocks-server/competitors";
import { eq, sql } from "drizzle-orm";
import { clientScopedId } from "./competitors.ts";

type DemoCreator = {
  readonly key: string;
  readonly name: string;
  readonly platform: CreatorPlatform;
  readonly followers: number;
  readonly niche: string;
};

const CREATORS: readonly DemoCreator[] = [
  { key: "meera", name: "Meera K", platform: "instagram", followers: 48_200, niche: "Home styling" },
  { key: "arjun", name: "Arjun and Tia", platform: "youtube", followers: 112_000, niche: "Small flats" },
  { key: "farah", name: "Farah N", platform: "instagram", followers: 21_500, niche: "Festive decor" },
  { key: "dev", name: "Dev S", platform: "instagram", followers: 9_400, niche: "Product videos" },
  { key: "lakshmi", name: "Lakshmi R", platform: "youtube", followers: 6_100, niche: "Family home" },
];

type DemoBooking = BookingTerms & {
  readonly creator: string;
  readonly campaign: "bedroom" | "quilt";
  readonly orders: number;
};

const BOOKINGS: readonly DemoBooking[] = [
  {
    creator: "meera",
    campaign: "bedroom",
    fee_paise: 1_800_000,
    product_cost_paise: 320_000,
    coupon_code: "MEERA10",
    payment: "paid",
    orders: 17,
  },
  {
    creator: "arjun",
    campaign: "bedroom",
    fee_paise: 3_500_000,
    product_cost_paise: 450_000,
    coupon_code: "ARJUNTIA",
    payment: "invoiced",
    orders: 9,
  },
  {
    creator: "farah",
    campaign: "bedroom",
    fee_paise: 1_200_000,
    product_cost_paise: 280_000,
    coupon_code: "FARAH10",
    payment: "paid",
    orders: 0,
  },
  {
    creator: "dev",
    campaign: "quilt",
    fee_paise: 900_000,
    product_cost_paise: 175_000,
    coupon_code: null,
    payment: "agreed",
    orders: 0,
  },
  {
    creator: "lakshmi",
    campaign: "quilt",
    fee_paise: 700_000,
    product_cost_paise: 175_000,
    coupon_code: null,
    payment: "agreed",
    orders: 0,
  },
];

type DemoDeliverable = {
  readonly key: string;
  readonly creator: string;
  readonly kind: DeliverableKind;
  readonly dueInDays: number;
  readonly state: "due" | "submitted" | "approved" | "posted";
  readonly color: number | null;
  readonly rightsDays: number | null;
};

const DELIVERABLES: readonly DemoDeliverable[] = [
  {
    key: "meera-post",
    creator: "meera",
    kind: "post",
    dueInDays: -36,
    state: "posted",
    color: 0xc97b5c,
    rightsDays: 120,
  },
  { key: "meera-reel", creator: "meera", kind: "reel", dueInDays: -33, state: "posted", color: null, rightsDays: null },
  {
    key: "arjun-video",
    creator: "arjun",
    kind: "long_video",
    dueInDays: -30,
    state: "posted",
    color: null,
    rightsDays: null,
  },
  {
    key: "farah-post",
    creator: "farah",
    kind: "post",
    dueInDays: -28,
    state: "posted",
    color: 0x8f6196,
    rightsDays: 12,
  },
  { key: "farah-story", creator: "farah", kind: "story", dueInDays: -4, state: "due", color: null, rightsDays: null },
  {
    key: "dev-photo",
    creator: "dev",
    kind: "photo",
    dueInDays: 2,
    state: "submitted",
    color: 0x58819d,
    rightsDays: null,
  },
  { key: "dev-short", creator: "dev", kind: "short_video", dueInDays: 9, state: "due", color: null, rightsDays: null },
  {
    key: "lakshmi-photo",
    creator: "lakshmi",
    kind: "photo",
    dueInDays: 1,
    state: "approved",
    color: 0x768e68,
    rightsDays: null,
  },
];

type SeedScope = { readonly clientId: string; readonly now: Date };

function rightsFrom(day: string, days: number | null): UsageRights {
  return days === null
    ? { kind: "none" }
    : {
        kind: "paid_ads",
        starts_on: addDays(day, -30),
        ends_on: addDays(day, days),
        proof: "Sample contract, usage clause",
      };
}

const CODES = BOOKINGS.flatMap((booking) =>
  booking.coupon_code === null ? [] : [{ code: booking.coupon_code, orders: booking.orders }],
);

async function putCodesOnOrders(db: Database, clientId: string): Promise<void> {
  const orders = cleanObject(clientId, "orders");
  const since = addDays(localDate(DEMO_DATA_END, DEFAULT_TIMEZONE), -20);
  await db.execute(sql`
    with codes as (
      select code, sum(orders) over (order by position) as upto, orders
      from jsonb_to_recordset(${JSON.stringify(CODES.map((row, position) => ({ ...row, position })))}::jsonb)
        as c (code text, orders int, position int)
    ),
    free as (
      select o.order_id, row_number() over (order by md5(o.order_id)) as place
      from ${orders} o
      join ${cleanObject(clientId, "order_attribution")} a on a.order_id = o.order_id
      where o.channel = 'shopify' and a.method = 'none' and o.created_at >= ${since}::date
        and (o.discount_codes = '{}' or o.discount_codes[1] in (select code from codes))
    )
    update ${orders} o set discount_codes = array[codes.code]
    from free join codes on free.place > codes.upto - codes.orders and free.place <= codes.upto
    where o.order_id = free.order_id`);
}

export async function seedDemoCreators(
  deps: { readonly db: Database; readonly assets: AssetStore },
  scope: SeedScope,
): Promise<{ readonly creators: number }> {
  const { db, assets } = deps;
  const { clientId } = scope;
  const [user] = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.role, "admin"))
    .limit(1);
  if (user === undefined) return { creators: 0 };
  const id = (key: string) => clientScopedId(clientId, `creator-demo:${key}`);
  const today = localDate(scope.now, DEFAULT_TIMEZONE);
  const saved = await db
    .insert(creatorSchema.creators)
    .values(
      CREATORS.map(({ key, ...creator }) => ({
        ...creator,
        id: id(key),
        clientId,
        handle: `sample.${key}`,
        createdBy: user.id,
      })),
    )
    .onConflictDoNothing()
    .returning({ id: creatorSchema.creators.id });
  await db
    .insert(creatorSchema.creatorCampaigns)
    .values([
      {
        id: id("bedroom"),
        clientId,
        name: "Festive bedroom makeover",
        kind: "influencer" as const,
        brief: "Show one bedroom before and after with a knitted bed cover set. Say what changed for your family.",
        startsOn: "2026-11-10",
        endsOn: "2026-11-30",
        createdBy: user.id,
      },
      {
        id: id("quilt"),
        clientId,
        name: "Winter quilt videos",
        kind: "ugc" as const,
        brief: "Short, natural videos and photos of the quilt in daily use. Answer whether it is too warm.",
        startsOn: addDays(today, -12),
        endsOn: addDays(today, 18),
        createdBy: user.id,
      },
    ])
    .onConflictDoNothing();
  await db
    .insert(creatorSchema.creatorBookings)
    .values(
      BOOKINGS.map((booking) => ({
        id: id(`booking:${booking.creator}`),
        clientId,
        campaignId: id(booking.campaign),
        creatorId: id(booking.creator),
        feePaise: booking.fee_paise,
        productCostPaise: booking.product_cost_paise,
        couponCode: booking.coupon_code,
        payment: booking.payment,
      })),
    )
    .onConflictDoNothing();
  const content = DELIVERABLES.map((row) => {
    const deliverableId = id(`deliverable:${row.key}`);
    return {
      row,
      deliverableId,
      assetRef:
        row.color === null ? null : creatorAssetKey({ clientId, fileId: deliverableId, contentType: "image/png" }),
    };
  });
  await Promise.all(
    content.flatMap(({ row, assetRef }) =>
      row.color === null || assetRef === null
        ? []
        : [assets.put(assetRef, { body: solidPng(row.color), contentType: "image/png" })],
    ),
  );
  await db
    .insert(creatorSchema.creatorDeliverables)
    .values(
      content.map(({ row, deliverableId, assetRef }) => {
        const approved = row.state === "approved" || row.state === "posted";
        const rights = rightsFrom(today, row.rightsDays);
        return {
          id: deliverableId,
          clientId,
          bookingId: id(`booking:${row.creator}`),
          kind: row.kind,
          dueOn: addDays(today, row.dueInDays),
          status: row.state,
          assetRef,
          ...(row.state === "posted"
            ? { postUrl: `https://social.example/${row.key}`, postedOn: addDays(today, row.dueInDays) }
            : {}),
          ...(approved ? { approvedBy: user.id, approvedAt: scope.now } : {}),
          ...(rights.kind === "none"
            ? {}
            : {
                rightsKind: rights.kind,
                rightsStartsOn: rights.starts_on,
                rightsEndsOn: rights.ends_on,
                rightsProof: rights.proof,
              }),
        };
      }),
    )
    .onConflictDoNothing();
  await putCodesOnOrders(db, clientId);
  return { creators: saved.length };
}
