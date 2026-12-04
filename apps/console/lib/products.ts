import { display, formatInr, formatInrCell, formatInrCompact, type Display } from "@citeladder/core";
import type { ProductAction, ProductMargin, ProductsData } from "@citeladder/db";
import type { KpiView } from "./home";
import { formatCount, summaryView, type InsightWindow, type SummaryView } from "./insights";

export type AiSays = { readonly word: string; readonly href: string };

export type ProductRowView = {
  readonly key: string;
  readonly title: string;
  readonly mrp: string;
  readonly units: string;
  readonly revenue: string;
  readonly adSpend: Display;
  readonly margin: Display;
  readonly loss: boolean;
  readonly stock: Display;
  readonly returns: Display;
  readonly aiSays: AiSays | null;
};

export type ProductsView = {
  readonly summary: SummaryView | null;
  readonly meta: string;
  readonly kpis: readonly KpiView[];
  readonly rows: readonly ProductRowView[];
};

const VERBS = new Map<string, string>([
  ["pause_ads", "Pause ads"],
  ["resume_ads", "Push"],
  ["fix_price", "Reprice"],
  ["fix_listing", "Fix listing"],
  ["copy_change", "Fix listing"],
]);

const PERCENT = 100;

function percent(value: number): string {
  return `${Math.round(value * PERCENT)}%`;
}

function count(value: number): Display {
  return { kind: "shown", text: formatCount(value) };
}

function known(rows: readonly ProductMargin[]) {
  return rows.flatMap((row) => (row.marginPaise === null ? [] : [{ ...row, marginPaise: row.marginPaise }]));
}

function kpis(data: ProductsData, window: InsightWindow): KpiView[] {
  const measured = known(data.rows);
  const margin = measured.reduce((sum, row) => sum + row.marginPaise, 0);
  const revenue = measured.reduce((sum, row) => sum + row.revenuePaise, 0);
  const share = revenue === 0 ? "" : `${percent(margin / revenue)} of revenue on these products. `;
  const lowStock = data.rows.filter(
    (row) => row.stock !== null && row.stock < data.lowStockUnits && row.adSpendPaise !== null && row.adSpendPaise > 0,
  );
  const none = measured.length === 0;
  return [
    {
      label: "Margin after ads",
      value: none ? { kind: "absent", reason: "not_measured" } : { kind: "shown", text: formatInrCompact(margin) },
      hint: `${share}Revenue minus cost price and the ad spend each product drove, ${window.label}; ${formatCount(measured.length)} of ${formatCount(data.rows.length)} products have a cost and ad data.`,
    },
    {
      label: "Loss-making after ads",
      value: none
        ? { kind: "absent", reason: "not_measured" }
        : count(measured.filter((row) => row.marginPaise < 0).length),
      hint: `Products with negative margin after ads, ${window.label}.`,
    },
    {
      label: "Low stock with ads on",
      value: count(lowStock.length),
      hint: `Under ${formatCount(data.lowStockUnits)} units in stock with ad spend in ${window.label}.`,
    },
    {
      label: "Price mismatches",
      value: display(data.priceMismatches, { format: formatCount, whenNull: "not_measured" }),
      hint: "Site price differs from the Meta or Google catalog, from the latest feed audit.",
    },
  ];
}

function aiSays(actions: readonly ProductAction[], scope: { readonly clientId: string; readonly productId: string }) {
  const action = actions.find((candidate) => candidate.productId === scope.productId);
  if (action === undefined) return null;
  return { word: VERBS.get(action.type) ?? "Review", href: `/c/${scope.clientId}/actions/${action.id}` };
}

function row(
  data: ProductsData,
  scope: { readonly clientId: string; readonly product: ProductMargin },
): ProductRowView {
  const { product } = scope;
  return {
    key: product.productId,
    title: product.title,
    mrp: formatInr(product.mrpPaise),
    units: formatCount(product.units),
    revenue: formatInrCell(product.revenuePaise),
    adSpend: display(product.adSpendPaise, { format: formatInrCell, whenNull: "not_measured" }),
    margin: display(product.marginPaise, {
      format: formatInrCell,
      whenNull: product.costPaise === null ? "not_set" : "not_measured",
    }),
    loss: product.marginPaise !== null && product.marginPaise < 0,
    stock: display(product.stock, { format: formatCount, whenNull: "not_measured" }),
    returns: display(product.returnRate, { format: percent, whenNull: "not_measured" }),
    aiSays: aiSays(data.actions, { clientId: scope.clientId, productId: product.productId }),
  };
}

export function productsView(
  data: ProductsData,
  scope: { readonly clientId: string; readonly timeZone: string; readonly window: InsightWindow },
): ProductsView {
  const source = data.costs.sheet > 0 ? "Shopify cost price and the cost sheet" : "Shopify cost price";
  return {
    summary: scope.window.latest
      ? summaryView(data.summary, { clientId: scope.clientId, timeZone: scope.timeZone, checkKey: "profit_by_product" })
      : null,
    meta: `${scope.window.label} · margin from ${source}`,
    kpis: kpis(data, scope.window),
    rows: data.rows.map((product) => row(data, { clientId: scope.clientId, product })),
  };
}
