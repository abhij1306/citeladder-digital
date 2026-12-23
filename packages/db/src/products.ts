import { LIMITS, PRIORITIES, thresholdsFor, type CheckKey } from "@citeladder/core";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "./connection.ts";
import { cleanObject, latestSummary, viewCall, type CheckSummary, type InsightQuery } from "./insights.ts";
import { actions, checks } from "./schema.ts";

const int = z.coerce.number().int();
const nullableInt = int.nullable();

const marginSchema = z
  .object({
    product_id: z.string(),
    title: z.string(),
    mrp_paise: int,
    cost_paise: nullableInt,
    stock: nullableInt,
    units: int,
    revenue_paise: int,
    ad_spend_paise: nullableInt,
    margin_paise: nullableInt,
    return_rate: z.coerce.number().nullable(),
  })
  .transform((row) => ({
    productId: row.product_id,
    title: row.title,
    mrpPaise: row.mrp_paise,
    costPaise: row.cost_paise,
    stock: row.stock,
    units: row.units,
    revenuePaise: row.revenue_paise,
    adSpendPaise: row.ad_spend_paise,
    marginPaise: row.margin_paise,
    returnRate: row.return_rate,
  }));
export type ProductMargin = z.output<typeof marginSchema>;

const costCountsSchema = z.object({ products: int, sheet: int, missing: int });
const feedSchema = z.object({ tracked: int, mismatches: int });
const productActionSchema = z.object({ id: z.string(), type: z.string(), product_id: z.string() });
const costRowSchema = z.object({ product_id: z.string(), title: z.string(), cost_paise: nullableInt });

export type ProductAction = { readonly id: string; readonly type: string; readonly productId: string };

export type ProductsData = {
  readonly hasProducts: boolean;
  readonly rows: readonly ProductMargin[];
  readonly costs: z.output<typeof costCountsSchema>;
  readonly priceMismatches: number | null;
  readonly lowStockUnits: number;
  readonly actions: readonly ProductAction[];
  readonly summary: CheckSummary | null;
};

export type ProductCost = { readonly productId: string; readonly title: string; readonly costPaise: number | null };

export async function storedThresholds(
  db: Database,
  check: { readonly clientId: string; readonly checkKey: CheckKey },
) {
  const [row] = await db
    .select({ thresholds: checks.thresholds })
    .from(checks)
    .where(and(eq(checks.clientId, check.clientId), eq(checks.checkKey, check.checkKey)));
  return thresholdsFor(check.checkKey, row?.thresholds ?? {});
}

const priorities = sql.join(
  PRIORITIES.map((priority) => sql`${priority}`),
  sql`, `,
);

async function productActions(db: Database, clientId: string): Promise<ProductAction[]> {
  const rows = await db.execute(sql`
    select a.id, a.proposal->>'type' as type, target.product_id
    from ${actions} a
    cross join lateral jsonb_array_elements_text(
      case when a.proposal ? 'product_id' then jsonb_build_array(a.proposal->'product_id')
        else coalesce(a.measurement->'params'->'product_ids', '[]'::jsonb) end
    ) as target (product_id)
    where a.client_id = ${clientId} and a.status = 'to_review' and target.product_id <> 'all'
    order by array_position(array[${priorities}]::text[], a.priority), a.created_at desc`);
  return rows.map((row) => {
    const parsed = productActionSchema.parse(row);
    return { id: parsed.id, type: parsed.type, productId: parsed.product_id };
  });
}

async function priceMismatches(db: Database, clientId: string): Promise<number | null> {
  const issues = cleanObject(clientId, "feed_issues");
  const [row] = await db.execute(sql`
    select count(*) as tracked,
      count(*) filter (
        where issue = 'price_mismatch' and last_seen >= (select max(last_seen) from ${issues}) - interval '1 day'
      ) as mismatches
    from ${issues}`);
  const counted = feedSchema.parse(row);
  return counted.tracked === 0 ? null : counted.mismatches;
}

const existsSchema = z.object({ has_products: z.boolean() });

export async function hasProducts(db: Database, clientId: string): Promise<boolean> {
  const [row] = await db.execute(
    sql`select exists (select 1 from ${cleanObject(clientId, "products")}) as has_products`,
  );
  return existsSchema.parse(row).has_products;
}

export async function productsData(db: Database, query: InsightQuery): Promise<ProductsData> {
  const products = cleanObject(query.clientId, "products");
  const [margins, costs, mismatches, thresholds, raised, summary] = await Promise.all([
    db.execute(sql`select * from ${viewCall(query, "v_product_margin", query.period)}`),
    db.execute(sql`
      select count(*) as products, count(*) filter (where cost_source = 'sheet') as sheet,
        count(*) filter (where cost_paise is null) as missing
      from ${products}`),
    priceMismatches(db, query.clientId),
    storedThresholds(db, { clientId: query.clientId, checkKey: "profit_by_product" }),
    productActions(db, query.clientId),
    latestSummary(db, { clientId: query.clientId, checkKey: "profit_by_product" }),
  ]);
  const counted = costCountsSchema.parse(costs[0]);
  return {
    hasProducts: counted.products > 0,
    rows: margins.map((row) => marginSchema.parse(row)),
    costs: counted,
    priceMismatches: mismatches,
    lowStockUnits: thresholds["low_stock_units"] ?? 0,
    actions: raised,
    summary,
  };
}

export async function productCosts(db: Database, clientId: string): Promise<ProductCost[]> {
  const products = cleanObject(clientId, "products");
  const rows = await db.execute(
    sql`select product_id, title, cost_paise from ${products} order by title, product_id limit ${LIMITS.costSheetRows}`,
  );
  return rows.map((row) => {
    const parsed = costRowSchema.parse(row);
    return { productId: parsed.product_id, title: parsed.title, costPaise: parsed.cost_paise };
  });
}

export type CostWrite =
  | { readonly kind: "written"; readonly updated: number }
  | { readonly kind: "unknown"; readonly productIds: readonly string[] };

const productIdSchema = z.object({ product_id: z.string() });

export function writeProductCosts(
  db: Database,
  sheet: {
    readonly clientId: string;
    readonly costs: readonly { readonly productId: string; readonly costPaise: number }[];
  },
): Promise<CostWrite> {
  if (sheet.costs.length === 0) return Promise.resolve({ kind: "written", updated: 0 });
  const products = cleanObject(sheet.clientId, "products");
  const ids = sql.join(
    sheet.costs.map((cost) => sql`${cost.productId}`),
    sql`, `,
  );
  const values = sql.join(
    sheet.costs.map((cost) => sql`(${cost.productId}, ${cost.costPaise}::bigint)`),
    sql`, `,
  );
  return db.transaction(async (tx) => {
    const found = await tx.execute(sql`select product_id from ${products} where product_id in (${ids}) for update`);
    const known = new Set(found.map((row) => productIdSchema.parse(row).product_id));
    const unknown = sheet.costs.map((cost) => cost.productId).filter((id) => !known.has(id));
    if (unknown.length > 0) return { kind: "unknown", productIds: unknown };
    const updated = await tx.execute(sql`
      update ${products} p set cost_paise = v.cost_paise, cost_source = 'sheet'
      from (values ${values}) as v (product_id, cost_paise)
      where p.product_id = v.product_id
      returning p.product_id`);
    return { kind: "written", updated: updated.length };
  });
}
