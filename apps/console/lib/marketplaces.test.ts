import type { ChannelMix, ListingRow, ReportImportRow } from "@citeladder/db";
import { describe, expect, it } from "vitest";
import { attributedKpis, channelCards, channelParam, listingRows, missingPeriods } from "./marketplaces";

function imported(periodFrom: string, periodTo: string, state: ReportImportRow["state"] = "imported"): ReportImportRow {
  return {
    importId: `${periodFrom}-${state}`,
    channel: "blinkit",
    reportType: "sales_daily",
    periodFrom,
    periodTo,
    state,
    rowsRead: 4,
    rowsRejected: state === "rejected" ? 4 : 0,
    rejections: [],
    uploadedBy: "marketer@cube27.local",
    uploadedAt: new Date("2026-11-20T00:00:00Z"),
  };
}

const amazon: ChannelMix = {
  channel: "amazon",
  orders: 187,
  units: 187,
  revenuePaise: 67_000_000,
  revenueShare: 0.35,
  feesPaise: 17_400_000,
  adSpendPaise: 4_900_000,
  marginPaise: -500_000,
  stockOuts: 0,
  lastOrderOn: "2026-11-30",
};

describe("marketplace views", () => {
  it("falls back to Shopify for an unknown channel", () => {
    expect(channelParam("ebay")).toBe("shopify");
    expect(channelParam("amazon")).toBe("amazon");
  });

  it("lists gaps between imported periods and since the last one, also after an older period is re-uploaded", () => {
    const rows = [
      imported("2026-11-01", "2026-11-12"),
      imported("2026-11-03", "2026-11-08"),
      imported("2026-11-15", "2026-11-22"),
    ];
    expect(missingPeriods(rows, "2026-11-24").map((gap) => [gap.channel, gap.report, gap.period])).toEqual([
      ["Blinkit", "sales_daily", "12 Nov 2026 to 14 Nov 2026"],
      ["Blinkit", "sales_daily", "22 Nov 2026 to 23 Nov 2026"],
    ]);
    expect(missingPeriods([imported("2026-11-01", "2026-11-24")], "2026-11-24")).toEqual([]);
  });

  it("builds a channel card with its level, a loss and the newest data day", () => {
    const [card] = channelCards([{ ...amazon, channel: "shopify" }, amazon], [imported("2026-11-01", "2026-11-08")]);
    expect(card?.level).toBe("Full");
    expect(card?.figures.map((figure) => [figure.label, figure.value, figure.loss === true])).toEqual([
      ["Sales", { kind: "shown", text: "₹6.7L" }, false],
      ["Fees", { kind: "shown", text: "₹1.74L" }, false],
      ["Ad spend", { kind: "shown", text: "₹49K" }, false],
      ["Margin after fees and ads", { kind: "shown", text: "−₹5K" }, true],
      ["Stock-outs", { kind: "shown", text: "0" }, false],
      ["Last data", { kind: "shown", text: "30 Nov 2026" }, false],
    ]);
  });

  it("labels marketplace ad sales as attributed and shows no ad figures for report-only channels", () => {
    const kpis = attributedKpis({ ...amazon, channel: "blinkit" }, { channel: "blinkit", ads: [], window: "Nov" });
    expect(kpis.map((kpi) => [kpi.label, kpi.value])).toEqual([
      ["Sales", { kind: "shown", text: "₹6.7L" }],
      ["Ad spend", { kind: "absent", reason: "not_connected" }],
      ["Ad sales", { kind: "absent", reason: "not_connected" }],
      ["ACoS", { kind: "absent", reason: "not_connected" }],
    ]);
    expect(kpis[2]?.hint).toContain("Attributed by the marketplace");
  });

  it("flags listing problems", () => {
    const listing: ListingRow = {
      channel: "flipkart",
      productId: "p1",
      title: "Cushion cover set of 5",
      channelProductId: "FSN1",
      pricePaise: 169_900,
      sitePricePaise: 199_900,
      stock: 0,
      status: "out_of_stock",
      imageCount: 1,
    };
    expect(listingRows([listing])[0]?.issues).toBe("Out of stock, Price 15% off the site price, Fewer than 2 images");
  });
});
