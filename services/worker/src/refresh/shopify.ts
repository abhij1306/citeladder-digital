import { DEFAULT_CURRENCY, LIMITS } from "@citeladder/core";
import { contactValue, type CleanTables, type ContactKeyer, type Database } from "@citeladder/db";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { CONSENT_COLUMNS, newestConsentSet } from "../consent.ts";
import type { RawRead, RawRow } from "@citeladder/ingest";
import { refreshStreams, type StreamReader } from "./raw-reads.ts";
import {
  excludedSet,
  inContactKeyOrder,
  instant,
  isBoundedId,
  lastByKey,
  providerId,
  rowChanges,
  rupeesToPaise,
  withinBytes,
} from "./values.ts";

export type RefreshScope = {
  readonly db: Database;
  readonly clientId: string;
  readonly tables: CleanTables;
  readonly contactKey: ContactKeyer;
};

const SHOPIFY = "shopify";
const ORDERS = { source: SHOPIFY, stream: "orders" };
const PRODUCTS = { source: SHOPIFY, stream: "products" };
const INVENTORY_ITEMS = { source: SHOPIFY, stream: "inventory_items" };
const CUSTOMERS = { source: SHOPIFY, stream: "customers" };
const nullableText = z.string().nullable().default(null);

const lineSchema = z.object({
  id: providerId,
  product_id: providerId.nullable().default(null),
  variant_id: providerId.nullable().default(null),
  quantity: z.number().int().positive(),
  price: rupeesToPaise,
});

const orderSchema = z.object({
  id: providerId,
  created_at: instant,
  cancelled_at: instant.nullable().default(null),
  financial_status: z.string().min(1),
  currency: z.string().default(DEFAULT_CURRENCY),
  total_price: rupeesToPaise,
  total_discounts: rupeesToPaise.default(0),
  discount_codes: z.array(z.object({ code: z.string().min(1) })).default([]),
  landing_site: nullableText,
  referring_site: nullableText,
  email: nullableText,
  customer: z.object({ email: nullableText, phone: nullableText }).nullable().default(null),
  line_items: z.array(lineSchema),
  refunds: z
    .array(z.object({ refund_line_items: z.array(z.object({ line_item_id: providerId, quantity: z.number().int() })) }))
    .default([]),
});

const consentSchema = z
  .object({ state: z.string(), consent_updated_at: instant.nullable().default(null) })
  .nullable()
  .default(null);

const customerSchema = z.object({
  email: nullableText,
  phone: nullableText,
  orders_count: z.number().int().nonnegative().default(0),
  total_spent: rupeesToPaise.default(0),
  email_marketing_consent: consentSchema,
  sms_marketing_consent: consentSchema,
  default_address: z.object({ city: nullableText }).nullable().default(null),
});

const productSchema = z.object({
  id: providerId,
  title: z.string().min(1),
  handle: z.string().min(1),
  status: z.string().min(1),
  image: z.object({ src: z.string() }).nullable().default(null),
  variants: z
    .array(
      z.object({
        price: rupeesToPaise,
        inventory_item_id: providerId.nullable().default(null),
        inventory_quantity: z.number().int().nullable().default(null),
      }),
    )
    .min(1),
});

const inventoryItemSchema = z.object({ id: providerId, cost: rupeesToPaise.nullable().default(null) });

type Order = z.infer<typeof orderSchema>;

function parseAll<T>(rows: readonly RawRow[], schema: z.ZodType<T>): T[] {
  return rows.map((row) => schema.parse(row.data));
}

export function landingParams(landingSite: string | null): URLSearchParams {
  if (landingSite === null) return new URLSearchParams();
  try {
    return new URL(landingSite, "https://shop.invalid").searchParams;
  } catch {
    return new URLSearchParams();
  }
}

function hostOf(referrer: string | null): string | null {
  if (referrer === null || referrer.trim() === "") return null;
  try {
    return new URL(referrer.includes("://") ? referrer : `https://${referrer}`).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

function orderRow(order: Order, contactKey: ContactKeyer) {
  const params = landingParams(order.landing_site);
  const contact = contactValue(order.customer?.email ?? null, order.email, order.customer?.phone ?? null);
  return {
    orderId: order.id,
    createdAt: order.created_at,
    totalPaise: order.total_price,
    discountPaise: order.total_discounts,
    discountCodes: order.discount_codes.map((code) => code.code),
    currency: order.currency,
    landingSite: withinBytes(order.landing_site, LIMITS.externalTextBytes),
    utmSource: params.get("utm_source"),
    utmMedium: params.get("utm_medium"),
    utmCampaign: params.get("utm_campaign"),
    referrerDomain: hostOf(order.referring_site),
    customerKey: contact === null ? null : contactKey(contact),
    financialStatus: order.financial_status,
    cancelledAt: order.cancelled_at,
  };
}

function lineRows(order: Order) {
  const refunded = new Map<string, number>();
  for (const line of order.refunds.flatMap((refund) => refund.refund_line_items)) {
    refunded.set(line.line_item_id, (refunded.get(line.line_item_id) ?? 0) + line.quantity);
  }
  return order.line_items.flatMap((line, index) =>
    line.product_id === null || !isBoundedId(line.product_id)
      ? []
      : [
          {
            orderId: order.id,
            lineNo: index + 1,
            productId: line.product_id,
            variantId: line.variant_id,
            qty: line.quantity,
            pricePaise: line.price,
            refundedQty: Math.min(line.quantity, Math.max(0, refunded.get(line.id) ?? 0)),
          },
        ],
  );
}

export function refreshOrders(scope: RefreshScope): Promise<RawRead> {
  const { db, tables } = scope;
  const orderSet = excludedSet(tables.orders, ["orderId", "channel", "regionState"]);
  const lineSet = excludedSet(tables.orderLines, ["orderId", "lineNo"]);
  const writeOrders = async (rows: readonly RawRow[]) => {
    const orders = lastByKey(
      parseAll(rows, orderSchema).filter((order) => isBoundedId(order.id)),
      (order) => order.id,
    );
    if (orders.length === 0) return;
    const lines = orders.flatMap(lineRows);
    await db.transaction(async (tx) => {
      await tx
        .insert(tables.orders)
        .values(orders.map((order) => orderRow(order, scope.contactKey)))
        .onConflictDoUpdate({
          target: tables.orders.orderId,
          set: orderSet,
          setWhere: sql`${eq(tables.orders.channel, "shopify")} and ${rowChanges(tables.orders, orderSet)}`,
        });
      if (lines.length > 0) {
        await tx
          .insert(tables.orderLines)
          .values(lines)
          .onConflictDoUpdate({
            target: [tables.orderLines.orderId, tables.orderLines.lineNo],
            set: lineSet,
            setWhere: sql`${rowChanges(tables.orderLines, lineSet)} and exists (select 1 from ${tables.orders} o where o.order_id = excluded.order_id and o.channel = 'shopify')`,
          });
      }
    });
  };
  return refreshStreams(scope, { records: ORDERS, lookups: [] }, (read) => read.fresh(ORDERS, writeOrders));
}

async function inventoryCosts(read: StreamReader): Promise<ReadonlyMap<string, number | null>> {
  const costs = new Map<string, number | null>();
  await read.whole(INVENTORY_ITEMS, (rows) => {
    for (const item of parseAll(rows, inventoryItemSchema)) costs.set(item.id, item.cost);
    return Promise.resolve();
  });
  return costs;
}

export function refreshProducts(scope: RefreshScope): Promise<RawRead> {
  const { db, tables } = scope;
  const set = {
    ...excludedSet(tables.products, ["productId", "costPaise", "costSource"]),
    costPaise: sql.raw(
      `case when "products"."cost_source" = 'sheet' then "products"."cost_paise" else coalesce(excluded."cost_paise", "products"."cost_paise") end`,
    ),
    costSource: sql.raw(
      `case when "products"."cost_source" = 'sheet' or excluded."cost_paise" is null then "products"."cost_source" else 'shopify' end`,
    ),
  };
  const writeProducts = async (rows: readonly RawRow[], costs: ReadonlyMap<string, number | null>) => {
    const products = lastByKey(
      parseAll(rows, productSchema).filter((product) => isBoundedId(product.id)),
      (product) => product.id,
    );
    if (products.length === 0) return;
    await db
      .insert(tables.products)
      .values(
        products.map((product) => {
          const [first] = product.variants;
          const stocks = product.variants.flatMap((variant) =>
            variant.inventory_quantity === null ? [] : [variant.inventory_quantity],
          );
          const costPaise = costs.get(first?.inventory_item_id ?? "") ?? null;
          return {
            productId: product.id,
            title: product.title,
            handle: product.handle,
            mrpPaise: first?.price ?? 0,
            costPaise,
            costSource: costPaise === null ? null : ("shopify" as const),
            stock: stocks.length === 0 ? null : stocks.reduce((sum, stock) => sum + stock, 0),
            status: product.status,
            imageUrl: product.image?.src ?? null,
            url: null,
          };
        }),
      )
      .onConflictDoUpdate({
        target: tables.products.productId,
        set,
        setWhere: rowChanges(tables.products, set),
      });
  };
  return refreshStreams(scope, { records: PRODUCTS, lookups: [INVENTORY_ITEMS] }, async (read) => {
    const costs = await inventoryCosts(read);
    return read.fresh(PRODUCTS, (rows) => writeProducts(rows, costs));
  });
}

const CONSENT_EVENTS = new Set(["subscribed", "unsubscribed"]);

function latestConsentEvent(
  consents: readonly ({ readonly state: string; readonly consent_updated_at: Date | null } | null)[],
): Date | null {
  return consents.reduce<Date | null>((latest, consent) => {
    const at = consent !== null && CONSENT_EVENTS.has(consent.state) ? consent.consent_updated_at : null;
    return at !== null && (latest === null || at > latest) ? at : latest;
  }, null);
}

export async function refreshContacts(scope: RefreshScope): Promise<RawRead> {
  const { db, tables } = scope;
  const set = {
    ...excludedSet(tables.contacts, ["contactKey", "segments", "lastOrderAt", ...CONSENT_COLUMNS]),
    ...newestConsentSet(tables.contacts, SHOPIFY),
  };
  const writeContacts = async (rows: readonly RawRow[]) => {
    const contacts = parseAll(rows, customerSchema).flatMap((customer) => {
      const value = contactValue(customer.email, customer.phone);
      if (value === null) return [];
      const email = customer.email_marketing_consent;
      const sms = customer.sms_marketing_consent;
      const emailOptIn = email?.state === "subscribed";
      const waOptIn = sms?.state === "subscribed";
      const consentAt = latestConsentEvent([email, sms]);
      return [
        {
          contactKey: scope.contactKey(value),
          emailOptIn,
          waOptIn,
          consentAt,
          consentSource: consentAt === null ? null : SHOPIFY,
          ordersCount: customer.orders_count,
          spentPaise: customer.total_spent,
          city: customer.default_address?.city ?? null,
        },
      ];
    });
    if (contacts.length === 0) return;
    await db
      .insert(tables.contacts)
      .values(inContactKeyOrder(contacts))
      .onConflictDoUpdate({
        target: tables.contacts.contactKey,
        set,
        setWhere: rowChanges(tables.contacts, set),
      });
  };
  const contacts = await refreshStreams(scope, { records: CUSTOMERS, lookups: [] }, (read) =>
    read.fresh(CUSTOMERS, writeContacts),
  );
  await db.execute(sql`
    with due as (
      select c.contact_key, o.last_order_at from ${tables.contacts} c
      join (
        select customer_key, max(created_at) as last_order_at from ${tables.orders}
        where customer_key is not null and cancelled_at is null
        group by customer_key
      ) o on o.customer_key = c.contact_key
      where c.last_order_at is distinct from o.last_order_at
      order by c.contact_key
      for no key update of c
    )
    update ${tables.contacts} c set last_order_at = due.last_order_at
    from due where c.contact_key = due.contact_key
  `);
  return contacts;
}
