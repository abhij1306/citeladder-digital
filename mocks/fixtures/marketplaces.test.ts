import { describe, expect, it } from "vitest";
import { PRODUCTS } from "./demo-spec.ts";
import { shopifyProductId } from "./generate.ts";
import { generateMarketplaceDemo, MARKETPLACE_SCENARIOS } from "./marketplaces.ts";

const demo = generateMarketplaceDemo();
const SHOPIFY_NOVEMBER_PAISE = 96_000_000;
const ORDER_FIELDS = ["channel", "createdAt", "orderId", "pricePaise", "productId", "qty", "regionState"];

function revenueOf(channels: readonly string[]): number {
  return demo.orders
    .filter((order) => channels.includes(order.channel))
    .reduce((sum, order) => sum + order.pricePaise * order.qty, 0);
}

describe("demo marketplace channel data", () => {
  it("is deterministic and keeps November order ids unique", () => {
    expect(generateMarketplaceDemo()).toEqual(demo);
    expect(new Set(demo.orders.map((order) => order.orderId)).size).toBe(demo.orders.length);
    expect(demo.orders.every((order) => order.createdAt.startsWith("2026-11-"))).toBe(true);
  });

  it("sells about 35 % on Amazon, 10 % on Flipkart and 5 % on quick commerce next to Shopify", () => {
    const total = SHOPIFY_NOVEMBER_PAISE + revenueOf(["amazon", "flipkart", "blinkit", "zepto", "instamart"]);
    const percent = (channels: readonly string[]) => Math.round((revenueOf(channels) / total) * 100);
    expect({
      amazonPaise: revenueOf(["amazon"]),
      amazon: percent(["amazon"]),
      flipkart: percent(["flipkart"]),
      quickCommerce: percent(["blinkit", "zepto", "instamart"]),
    }).toEqual({ amazonPaise: 67_156_300, amazon: 35, flipkart: 10, quickCommerce: 5 });
  });

  it("keeps marketplace orders free of buyer data and gives each line its fees", () => {
    expect(demo.orders.every((order) => Object.keys(order).toSorted().join() === ORDER_FIELDS.join())).toBe(true);
    const fees = new Map(demo.fees.map((fee) => [fee.orderId, fee]));
    expect(demo.orders.every((order) => (fees.get(order.orderId)?.commissionPaise ?? 0) > 0)).toBe(true);
  });

  it("plants the low-stock Amazon product with ads running and the Flipkart price gap", () => {
    const { lowStockWithAds, priceGap } = MARKETPLACE_SCENARIOS;
    const lastFortnight = demo.orders.filter(
      (order) =>
        order.channel === lowStockWithAds.channel &&
        order.productId === lowStockWithAds.productId &&
        order.createdAt >= "2026-11-17",
    ).length;
    expect((lowStockWithAds.stock * 14) / lastFortnight).toBe(lowStockWithAds.days);
    expect(
      demo.adDays.some(
        (day) => day.productId === lowStockWithAds.productId && day.date === "2026-11-30" && day.spendPaise > 0,
      ),
    ).toBe(true);
    const shopifyPrice = (PRODUCTS[4]?.mrp ?? 0) * 100;
    const flipkart = demo.listings.find(
      (row) => row.channel === priceGap.channel && row.productId === priceGap.productId,
    );
    expect(priceGap.productId).toBe(shopifyProductId(4));
    expect(flipkart?.pricePaise).toBe(priceGap.pricePaise);
    expect((shopifyPrice - priceGap.pricePaise) / shopifyPrice).toBeGreaterThan(0.1);
  });

  it("plants Amazon search terms with spend and no sales", () => {
    const totals = new Map<string, { spend: number; orders: number }>();
    for (const day of demo.searchTerms.filter((row) => row.platform === "amazon_ads")) {
      const total = totals.get(day.searchTerm) ?? { spend: 0, orders: 0 };
      totals.set(day.searchTerm, { spend: total.spend + day.spendPaise, orders: total.orders + day.platformOrders });
    }
    const wasted = [...totals].filter(([, total]) => total.spend > 0 && total.orders === 0).map(([term]) => term);
    expect(wasted.toSorted()).toEqual([...MARKETPLACE_SCENARIOS.wastedSearchTerms].toSorted());
  });
});
