import {
  catalogItem,
  listInventory,
  listListings,
  listOrders,
  listSettlements,
  orderItems,
  settlementEvents,
  type AmazonSpConfig,
  type SpFee,
  type SpListing,
  type SpOrder,
  type SpOrderItem,
  type SpOrderStatus,
  type SpSettlement,
} from "@citeladder/adapters/amazon-sp";
import { DEFAULT_CURRENCY, LIMITS, type ListingStatus } from "@citeladder/core";
import { cleanTablesFor, connectionRefs, type Database } from "@citeladder/db";
import { createHash } from "node:crypto";
import { and, eq, inArray, lt, sql } from "drizzle-orm";

export type AmazonSpConnect = (input: {
  readonly clientId: string;
  readonly sellerId: string;
}) => (() => Promise<AmazonSpConfig>) | null;

export type AmazonSpCounts = Readonly<Record<string, number | string>>;

export const NO_AMAZON_SP_CONNECTION = "no Amazon Selling Partner connection";
export const AMAZON_SP_NOT_CONFIGURED =
  "AMAZON_SP_API_BASE, AMAZON_SP_CLIENT_ID, AMAZON_SP_CLIENT_SECRET or AMAZON_SP_REFRESH_TOKEN_<SLUG> is not set";

const CHANNEL = "amazon" as const;
const UNPRICED: ReadonlySet<SpOrderStatus> = new Set(["Pending", "PendingAvailability"]);

export type FeeAmounts = {
  readonly commissionPaise: number;
  readonly fixedFeePaise: number;
  readonly shippingPaise: number;
  readonly returnsPaise: number;
  readonly adDeductionPaise: number;
  readonly taxOnFeesPaise: number;
};

type FeeBucket = "taxOnFeesPaise" | "commissionPaise" | "shippingPaise" | "fixedFeePaise";

const NO_FEES: FeeAmounts = {
  commissionPaise: 0,
  fixedFeePaise: 0,
  shippingPaise: 0,
  returnsPaise: 0,
  adDeductionPaise: 0,
  taxOnFeesPaise: 0,
};

export function feeBucket(type: string): FeeBucket {
  if (/tax|gst/i.test(type)) return "taxOnFeesPaise";
  if (/commission/i.test(type)) return "commissionPaise";
  if (/fba|shipping|weight|pick|fulfil|delivery/i.test(type)) return "shippingPaise";
  return "fixedFeePaise";
}

function cost(fees: readonly SpFee[]): number {
  return -fees.reduce((total, fee) => total + fee.paise, 0);
}

export function shipmentFees(fees: readonly SpFee[]): FeeAmounts {
  const sums = new Map<FeeBucket, number>();
  for (const fee of fees) sums.set(feeBucket(fee.type), (sums.get(feeBucket(fee.type)) ?? 0) - fee.paise);
  const bucket = (name: FeeBucket) => Math.max(0, sums.get(name) ?? 0);
  return {
    ...NO_FEES,
    commissionPaise: bucket("commissionPaise"),
    fixedFeePaise: bucket("fixedFeePaise"),
    shippingPaise: bucket("shippingPaise"),
    taxOnFeesPaise: bucket("taxOnFeesPaise"),
  };
}

export function refundFees(fees: readonly SpFee[]): FeeAmounts {
  return { ...NO_FEES, returnsPaise: Math.max(0, cost(fees)) };
}

function fits(text: string): boolean {
  return Buffer.byteLength(text) <= LIMITS.externalIdBytes;
}

function fitsText(text: string | null): string | null {
  return text !== null && Buffer.byteLength(text) <= LIMITS.externalTextBytes ? text : null;
}

type FetchedOrder = { readonly order: SpOrder; readonly items: readonly SpOrderItem[] };

function inTurnForRateLimit<T, R>(items: readonly T[], work: (item: T) => Promise<R>): Promise<R[]> {
  return items.reduce<Promise<R[]>>(async (previous, item) => {
    const done = await previous;
    return [...done, await work(item)];
  }, Promise.resolve([]));
}

async function itemsOneAtATimeForRateLimit(cfg: AmazonSpConfig, orderIds: readonly string[]) {
  const pairs = await inTurnForRateLimit(
    orderIds,
    async (orderId) => [orderId, await orderItems(cfg, orderId)] as const,
  );
  return new Map<string, readonly SpOrderItem[]>(pairs);
}

function writable(item: SpOrderItem): boolean {
  return item.qty > 0 && fits(item.asin);
}

function lineNumbers(items: readonly SpOrderItem[]): Map<string, number> {
  return new Map(
    items
      .filter(writable)
      .toSorted((left, right) => left.orderItemId.localeCompare(right.orderItemId))
      .map((item, index) => [item.orderItemId, index + 1]),
  );
}

async function confirmedProducts(db: Database, clientId: string): Promise<Map<string, string>> {
  const map = cleanTablesFor(clientId).productChannelMap;
  const rows = await db
    .select({ asin: map.channelProductId, productId: map.productId })
    .from(map)
    .where(and(eq(map.channel, CHANNEL), eq(map.matchStatus, "confirmed")));
  return new Map(rows.flatMap((row) => (row.productId === null ? [] : [[row.asin, row.productId]])));
}

async function knownOrders(db: Database, input: { clientId: string; orderIds: readonly string[] }) {
  if (input.orderIds.length === 0) return [];
  const orders = cleanTablesFor(input.clientId).orders;
  const rows = await db
    .select({ orderId: orders.orderId })
    .from(orders)
    .where(and(eq(orders.channel, CHANNEL), inArray(orders.orderId, [...input.orderIds])));
  return rows.map((row) => row.orderId);
}

async function storedLinks(db: Database, input: { clientId: string; feeIds: readonly string[] }) {
  if (input.feeIds.length === 0) return new Map<string, { orderId: string; lineNo: number }>();
  const fees = cleanTablesFor(input.clientId).marketplaceFees;
  const rows = await db
    .select({ feeId: fees.feeId, orderId: fees.orderId, lineNo: fees.lineNo })
    .from(fees)
    .where(and(eq(fees.channel, CHANNEL), inArray(fees.feeId, [...input.feeIds])));
  return new Map(
    rows.flatMap((row) =>
      row.orderId === null || row.lineNo === null ? [] : [[row.feeId, { orderId: row.orderId, lineNo: row.lineNo }]],
    ),
  );
}

function listingStatus(listing: SpListing, stock: number | null): ListingStatus {
  const buyable = listing.statuses.includes("BUYABLE") && listing.pricePaise !== null;
  if (stock === 0) return "out_of_stock";
  if (buyable) return "active";
  return listing.hasErrors ? "suppressed" : "inactive";
}

function orderRow(fetched: FetchedOrder) {
  const { order, items } = fetched;
  const cancelled = order.status === "Canceled";
  return {
    orderId: order.orderId,
    createdAt: order.purchasedAt,
    totalPaise: order.totalPaise ?? items.reduce((total, item) => total + (item.itemPricePaise ?? 0), 0),
    currency: order.currency ?? DEFAULT_CURRENCY,
    financialStatus: cancelled ? "voided" : "paid",
    cancelledAt: cancelled ? order.updatedAt : null,
    channel: CHANNEL,
    regionState: order.regionState !== null && fits(order.regionState) ? order.regionState : null,
  } as const;
}

function lineRows(fetched: FetchedOrder, products: ReadonlyMap<string, string>) {
  const numbers = lineNumbers(fetched.items);
  return fetched.items.flatMap((item) => {
    const lineNo = numbers.get(item.orderItemId);
    if (lineNo === undefined) return [];
    return [
      {
        orderId: fetched.order.orderId,
        lineNo,
        productId: products.get(item.asin) ?? item.asin,
        qty: item.qty,
        pricePaise: Math.max(0, Math.round((item.itemPricePaise ?? 0) / item.qty)),
      },
    ];
  });
}

export type FeeRow = FeeAmounts & {
  readonly feeId: string;
  readonly channel: typeof CHANNEL;
  readonly orderId: string | null;
  readonly lineNo: number | null;
  readonly settlementRef: string | null;
  readonly postedAt: Date;
};

type LineEvent = FeeAmounts & {
  readonly feeId: string;
  readonly orderId: string;
  readonly orderItemId: string | null;
  readonly postedAt: Date;
};

function serviceFeeId(groupId: string, event: { reason: string | null; fees: readonly SpFee[] }): string {
  const digest = createHash("sha256").update(JSON.stringify(event)).digest("hex").slice(0, 16);
  return `amzn:${groupId}:service:${digest}`;
}

function sumAmounts(left: FeeAmounts, right: FeeAmounts): FeeAmounts {
  return {
    commissionPaise: left.commissionPaise + right.commissionPaise,
    fixedFeePaise: left.fixedFeePaise + right.fixedFeePaise,
    shippingPaise: left.shippingPaise + right.shippingPaise,
    returnsPaise: left.returnsPaise + right.returnsPaise,
    adDeductionPaise: left.adDeductionPaise + right.adDeductionPaise,
    taxOnFeesPaise: left.taxOnFeesPaise + right.taxOnFeesPaise,
  };
}

export function mergeFees(rows: readonly FeeRow[]): FeeRow[] {
  const merged = new Map<string, FeeRow>();
  for (const row of rows) {
    const seen = merged.get(row.feeId);
    merged.set(row.feeId, seen === undefined ? row : { ...seen, ...sumAmounts(seen, row) });
  }
  return [...merged.values()];
}

type FeeInput = { clientId: string; db: Database; since: Date; lines: Map<string, Map<string, number>> };

async function feeRowsInTurn(cfg: AmazonSpConfig, input: FeeInput): Promise<FeeRow[]> {
  const groups = await listSettlements(cfg, input.since);
  const perGroup = await inTurnForRateLimit(groups, (group) => groupFeeRows(cfg, { ...input, group }));
  return mergeFees(perGroup.flat().filter((row) => fits(row.feeId) && fits(row.settlementRef ?? "")));
}

async function groupFeeRows(cfg: AmazonSpConfig, input: FeeInput & { group: SpSettlement }): Promise<FeeRow[]> {
  const { group } = input;
  const rows: FeeRow[] = [];
  const events = await settlementEvents(cfg, group.groupId);
  const lineEvents: LineEvent[] = [
    ...events.shipments.map((event) => ({ event, kind: "ship", amounts: shipmentFees(event.fees) })),
    ...events.refunds.map((event) => ({ event, kind: "refund", amounts: refundFees(event.fees) })),
  ].map(({ event, kind, amounts }) => ({
    ...amounts,
    feeId: `amzn:${event.orderId}:${event.ref}:${kind}:${event.postedAt.toISOString()}`,
    orderId: event.orderId,
    orderItemId: event.orderItemId,
    postedAt: event.postedAt,
  }));
  const unresolved = lineEvents.filter((event) => !input.lines.has(event.orderId));
  const stored = await storedLinks(input.db, {
    clientId: input.clientId,
    feeIds: unresolved.map((event) => event.feeId),
  });
  const missing = [...new Set(unresolved.filter((event) => !stored.has(event.feeId)).map((event) => event.orderId))];
  const known = await knownOrders(input.db, { clientId: input.clientId, orderIds: missing });
  const fetched = await itemsOneAtATimeForRateLimit(cfg, known);
  for (const [orderId, items] of fetched) input.lines.set(orderId, lineNumbers(items));
  const settledAt = group.endedAt ?? group.startedAt ?? new Date(0);
  for (const { orderId, orderItemId, ...event } of lineEvents) {
    const lineNo = orderItemId === null ? undefined : input.lines.get(orderId)?.get(orderItemId);
    const link = lineNo === undefined ? (stored.get(event.feeId) ?? null) : { orderId, lineNo };
    rows.push({
      ...event,
      channel: CHANNEL,
      orderId: link?.orderId ?? null,
      lineNo: link?.lineNo ?? null,
      settlementRef: group.groupId,
    });
  }
  for (const event of events.serviceFees) {
    rows.push({
      ...shipmentFees(event.fees),
      feeId: serviceFeeId(group.groupId, event),
      channel: CHANNEL,
      orderId: null,
      lineNo: null,
      settlementRef: group.groupId,
      postedAt: settledAt,
    });
  }
  for (const event of events.productAds) {
    rows.push({
      ...NO_FEES,
      adDeductionPaise: Math.max(0, -event.paise),
      feeId: `amzn:${group.groupId}:ads:${event.invoiceId}`,
      channel: CHANNEL,
      orderId: null,
      lineNo: null,
      settlementRef: group.groupId,
      postedAt: event.postedAt,
    });
  }
  return rows;
}

async function listingRowsInTurn(cfg: AmazonSpConfig, input: { products: ReadonlyMap<string, string>; now: Date }) {
  const [listings, inventory] = await Promise.all([listListings(cfg), listInventory(cfg)]);
  const fulfillable = new Map<string, number>();
  for (const row of inventory) fulfillable.set(row.asin, (fulfillable.get(row.asin) ?? 0) + row.fulfillable);
  const seen = new Set<string>();
  const matched = listings.flatMap((listing) => {
    const productId = listing.asin === null ? undefined : input.products.get(listing.asin);
    const pricePaise = listing.pricePaise ?? listing.listPricePaise;
    if (listing.asin === null || productId === undefined || seen.has(productId) || pricePaise === null) return [];
    seen.add(productId);
    return [{ listing, asin: listing.asin, productId, pricePaise }];
  });
  const rows = await inTurnForRateLimit(matched, async (entry) => {
    const catalog = await catalogItem(cfg, entry.asin);
    const amazonStock = fulfillable.get(entry.asin);
    const known = [amazonStock, entry.listing.merchantQuantity ?? undefined].filter((value) => value !== undefined);
    const stock = known.length === 0 ? null : known.reduce((total, value) => total + value, 0);
    const status = listingStatus(entry.listing, stock);
    return {
      channel: CHANNEL,
      productId: entry.productId,
      channelProductId: entry.asin,
      pricePaise: entry.pricePaise,
      mrpPaise: entry.listing.listPricePaise ?? entry.pricePaise,
      stock,
      status,
      available: status === "active",
      title: fitsText(entry.listing.title ?? catalog.title),
      bulletPoints: [...entry.listing.bulletPoints],
      imageCount: catalog.imageCount,
      observedAt: input.now,
    };
  });
  const unmatched = listings.filter((listing) => listing.asin === null || !input.products.has(listing.asin));
  return { rows, listings, unmatched: unmatched.length };
}

type SellerResult = {
  readonly orders: number;
  readonly ordersPending: number;
  readonly lines: number;
  readonly linesUnmatched: number;
  readonly lineFees: number;
  readonly settlementFees: number;
  readonly listings: number;
  readonly listingsUnmatched: number;
  readonly newChannelProducts: number;
};

async function ingestSeller(
  deps: { readonly db: Database; readonly now: () => Date },
  input: { cfg: AmazonSpConfig; clientId: string; ordersSince: Date; settlementsSince: Date },
): Promise<SellerResult> {
  const { cfg, clientId } = input;
  const orders = await listOrders(cfg, input.ordersSince);
  const ready = orders.filter((order) => !UNPRICED.has(order.status) && fits(order.orderId));
  const items = await itemsOneAtATimeForRateLimit(
    cfg,
    ready.map((order) => order.orderId),
  );
  const fetched = ready.map((order) => ({ order, items: items.get(order.orderId) ?? [] }));
  const products = await confirmedProducts(deps.db, clientId);
  const matchedIds = new Set(products.values());
  const orderRows = fetched.map(orderRow);
  const allLines = fetched.flatMap((entry) => lineRows(entry, products));
  const lineMap = new Map(fetched.map((entry) => [entry.order.orderId, lineNumbers(entry.items)]));
  const feeCandidates = await feeRowsInTurn(cfg, {
    clientId,
    db: deps.db,
    since: input.settlementsSince,
    lines: lineMap,
  });
  const listed = await listingRowsInTurn(cfg, { products, now: deps.now() });
  const asins = new Set(
    [
      ...fetched.flatMap((entry) => entry.items.map((item) => item.asin)),
      ...listed.listings.flatMap((listing) => listing.asin ?? []),
    ].filter((asin) => !products.has(asin) && fits(asin)),
  );
  const tables = cleanTablesFor(clientId);
  const written = await deps.db.transaction(async (tx) => {
    const added =
      asins.size === 0
        ? []
        : await tx
            .insert(tables.productChannelMap)
            .values(
              [...asins].map((asin) => ({
                channel: CHANNEL,
                channelProductId: asin,
                productId: null,
                matchStatus: "unmatched" as const,
              })),
            )
            .onConflictDoNothing()
            .returning({ asin: tables.productChannelMap.channelProductId });
    const upserted =
      orderRows.length === 0
        ? []
        : await tx
            .insert(tables.orders)
            .values(orderRows)
            .onConflictDoUpdate({
              target: tables.orders.orderId,
              set: {
                totalPaise: sql`excluded.total_paise`,
                currency: sql`excluded.currency`,
                financialStatus: sql`excluded.financial_status`,
                cancelledAt: sql`coalesce(${tables.orders.cancelledAt}, excluded.cancelled_at)`,
                regionState: sql`excluded.region_state`,
              },
              setWhere: sql`${tables.orders.channel} = 'amazon'`,
            })
            .returning({ orderId: tables.orders.orderId });
    const amazonIds = new Set(upserted.map((row) => row.orderId));
    const foreign = new Set(orderRows.map((row) => row.orderId).filter((id) => !amazonIds.has(id)));
    const lines = allLines.filter((line) => !foreign.has(line.orderId));
    const fees = feeCandidates.map((fee) =>
      fee.orderId !== null && foreign.has(fee.orderId) ? { ...fee, orderId: null, lineNo: null } : fee,
    );
    if (lines.length > 0) {
      await tx
        .insert(tables.orderLines)
        .values(lines)
        .onConflictDoUpdate({
          target: [tables.orderLines.orderId, tables.orderLines.lineNo],
          set: { productId: sql`excluded.product_id`, qty: sql`excluded.qty`, pricePaise: sql`excluded.price_paise` },
        });
    }
    if (fees.length > 0) {
      await tx
        .insert(tables.marketplaceFees)
        .values(fees)
        .onConflictDoUpdate({
          target: tables.marketplaceFees.feeId,
          set: {
            orderId: sql`excluded.order_id`,
            lineNo: sql`excluded.line_no`,
            settlementRef: sql`excluded.settlement_ref`,
            postedAt: sql`excluded.posted_at`,
            commissionPaise: sql`excluded.commission_paise`,
            fixedFeePaise: sql`excluded.fixed_fee_paise`,
            shippingPaise: sql`excluded.shipping_paise`,
            returnsPaise: sql`excluded.returns_paise`,
            adDeductionPaise: sql`excluded.ad_deduction_paise`,
            taxOnFeesPaise: sql`excluded.tax_on_fees_paise`,
          },
        });
    }
    if (listed.rows.length > 0) {
      await tx
        .insert(tables.listings)
        .values(listed.rows)
        .onConflictDoUpdate({
          target: [tables.listings.channel, tables.listings.productId],
          set: {
            channelProductId: sql`excluded.channel_product_id`,
            pricePaise: sql`excluded.price_paise`,
            mrpPaise: sql`excluded.mrp_paise`,
            stock: sql`excluded.stock`,
            status: sql`excluded.status`,
            available: sql`excluded.available`,
            title: sql`excluded.title`,
            bulletPoints: sql`excluded.bullet_points`,
            imageCount: sql`excluded.image_count`,
            observedAt: sql`excluded.observed_at`,
          },
        });
    }
    return { added: added.length, lines, fees };
  });
  const { lines, fees } = written;
  return {
    orders: orderRows.length,
    ordersPending: orders.length - ready.length,
    lines: lines.length,
    linesUnmatched: lines.filter((line) => !matchedIds.has(line.productId)).length,
    lineFees: fees.filter((fee) => fee.orderId !== null).length,
    settlementFees: fees.filter((fee) => fee.orderId === null).length,
    listings: listed.rows.length,
    listingsUnmatched: listed.unmatched,
    newChannelProducts: written.added,
  };
}

export async function ingestAmazonSp(
  deps: { readonly db: Database; readonly connect: AmazonSpConnect; readonly now: () => Date },
  input: { readonly clientId: string; readonly ordersSince: Date; readonly settlementsSince: Date },
): Promise<AmazonSpCounts> {
  const sellers = await connectionRefs(deps.db, { clientId: input.clientId, kind: "amazon_sp" });
  if (sellers.length === 0) return { skipped: NO_AMAZON_SP_CONNECTION };
  const totals = new Map<string, number>();
  const now = deps.now();
  const openers = sellers.map((sellerId) => deps.connect({ clientId: input.clientId, sellerId }));
  if (openers.some((open) => open === null)) return { skipped: AMAZON_SP_NOT_CONFIGURED };
  const results = await inTurnForRateLimit(openers, async (open) =>
    open === null ? null : ingestSeller({ db: deps.db, now: () => now }, { ...input, cfg: await open() }),
  );
  for (const result of results) {
    for (const [key, value] of Object.entries(result ?? {})) totals.set(key, (totals.get(key) ?? 0) + value);
  }
  const listings = cleanTablesFor(input.clientId).listings;
  const stale = await deps.db
    .update(listings)
    .set({ status: "inactive", available: false })
    .where(and(eq(listings.channel, CHANNEL), lt(listings.observedAt, now)))
    .returning({ productId: listings.productId });
  return { sellers: sellers.length, ...Object.fromEntries(totals), listingsGone: stale.length };
}
