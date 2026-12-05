import { DEFAULT_CURRENCY } from "@citeladder/core";
import { cleanTablesFor, type Database } from "@citeladder/db";
import type { DemoMarketplaceData } from "@citeladder/mocks-server/marketplaces";

export type MarketplaceSeedResult = {
  readonly orders: number;
  readonly listings: number;
  readonly adDays: number;
  readonly searchTermDays: number;
};

export async function seedDemoMarketplaces(
  db: Database,
  input: { readonly clientId: string; readonly data: DemoMarketplaceData },
): Promise<MarketplaceSeedResult> {
  const tables = cleanTablesFor(input.clientId);
  const { data } = input;
  return db.transaction(async (tx) => {
    const orders = await tx
      .insert(tables.orders)
      .values(
        data.orders.map((order) => ({
          orderId: order.orderId,
          createdAt: new Date(order.createdAt),
          totalPaise: order.pricePaise * order.qty,
          currency: DEFAULT_CURRENCY,
          financialStatus: "paid",
          channel: order.channel,
          regionState: order.regionState,
        })),
      )
      .onConflictDoNothing()
      .returning({ orderId: tables.orders.orderId });
    await tx
      .insert(tables.orderLines)
      .values(
        data.orders.map((order) => ({
          orderId: order.orderId,
          lineNo: 1,
          productId: order.productId,
          qty: order.qty,
          pricePaise: order.pricePaise,
        })),
      )
      .onConflictDoNothing();
    await tx
      .insert(tables.marketplaceFees)
      .values(data.fees.map((fee) => ({ ...fee, postedAt: new Date(fee.postedAt) })))
      .onConflictDoNothing();
    await tx
      .insert(tables.productChannelMap)
      .values(data.productMap.map((row) => ({ ...row })))
      .onConflictDoNothing();
    const listings = await tx
      .insert(tables.listings)
      .values(
        data.listings.map((row) => ({
          ...row,
          bulletPoints: [...row.bulletPoints],
          observedAt: new Date(row.observedAt),
        })),
      )
      .onConflictDoNothing()
      .returning({ productId: tables.listings.productId });
    await tx
      .insert(tables.campaigns)
      .values(data.campaigns.map((row) => ({ ...row })))
      .onConflictDoNothing();
    const adDays = await tx
      .insert(tables.adDaily)
      .values(data.adDays.map((row) => ({ ...row })))
      .onConflictDoNothing()
      .returning({ date: tables.adDaily.date });
    const searchTermDays = await tx
      .insert(tables.searchTermDaily)
      .values(data.searchTerms.map((row) => ({ ...row })))
      .onConflictDoNothing()
      .returning({ date: tables.searchTermDaily.date });
    return {
      orders: orders.length,
      listings: listings.length,
      adDays: adDays.length,
      searchTermDays: searchTermDays.length,
    };
  });
}
