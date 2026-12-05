import {
  addDays,
  display,
  formatInrCell,
  formatInrCompact,
  formatLocalDate,
  SALES_CHANNEL_NAMES,
  SALES_CHANNELS,
  type Display,
  type MarketplaceChannel,
  type SalesChannel,
} from "@citeladder/core";
import type {
  ChannelMix,
  ChannelProduct,
  ImportedPeriod,
  ListingRow,
  MarketplaceAd,
  ReportImportRow,
} from "@citeladder/db";
import { z } from "zod";
import { formatCount } from "./insights";

export type ChannelLevel = { readonly level: string; readonly detail: string };

export const CHANNEL_LEVELS: Readonly<Record<MarketplaceChannel, ChannelLevel>> = {
  amazon: { level: "Full", detail: "Selling Partner API reads and Amazon Ads with approved writes" },
  flipkart: { level: "Partial", detail: "Seller API reads; ad reports uploaded" },
  blinkit: { level: "Report upload", detail: "Portal reports, analysis only" },
  zepto: { level: "Report upload", detail: "Portal reports, analysis only" },
  instamart: { level: "Report upload", detail: "Portal reports, analysis only" },
  myntra: { level: "Report upload", detail: "Portal reports, analysis only" },
  nykaa: { level: "Report upload", detail: "Portal reports, analysis only" },
};

const AD_CHANNEL: Readonly<Record<MarketplaceAd["platform"], MarketplaceChannel>> = {
  amazon_ads: "amazon",
  flipkart_ads: "flipkart",
};

const channelSchema = z.enum(SALES_CHANNELS);

export function channelParam(value: string | undefined): SalesChannel {
  const parsed = channelSchema.safeParse(value);
  return parsed.success ? parsed.data : "shopify";
}

export function isMarketplace(channel: SalesChannel): channel is MarketplaceChannel {
  return channel !== "shopify";
}

export function channelName(channel: SalesChannel): string {
  return SALES_CHANNEL_NAMES[channel];
}

function inr(value: number | null, whenNull: "not_measured" | "not_connected" = "not_measured"): Display {
  return display(value, { format: formatInrCell, whenNull });
}

function newest(dates: readonly (string | null)[]): string | null {
  return dates.reduce<string | null>(
    (best, date) => (date !== null && (best === null || date > best) ? date : best),
    null,
  );
}

export function lastDataDay(
  channel: SalesChannel,
  scope: { mix: readonly ChannelMix[]; imports: readonly ReportImportRow[] },
) {
  const ordered = scope.mix.find((row) => row.channel === channel)?.lastOrderOn ?? null;
  const reported = scope.imports
    .filter((row) => row.channel === channel && row.state === "imported" && row.rowsRead > 0)
    .map((row) => addDays(row.periodTo, -1));
  return newest([ordered, ...reported]);
}

export type ChannelCardView = {
  readonly channel: MarketplaceChannel;
  readonly name: string;
  readonly level: string;
  readonly figures: readonly { readonly label: string; readonly value: Display; readonly loss?: boolean }[];
};

export function channelCards(mix: readonly ChannelMix[], imports: readonly ReportImportRow[]): ChannelCardView[] {
  return mix.flatMap((row) => {
    const { channel } = row;
    if (!isMarketplace(channel)) return [];

    const last = lastDataDay(channel, { mix, imports });
    return [
      {
        channel,
        name: channelName(channel),
        level: CHANNEL_LEVELS[channel].level,
        figures: [
          { label: "Sales", value: { kind: "shown", text: formatInrCompact(row.revenuePaise) } },
          { label: "Fees", value: display(row.feesPaise, { format: formatInrCompact, whenNull: "not_measured" }) },
          {
            label: "Ad spend",
            value: display(row.adSpendPaise, {
              format: formatInrCompact,
              whenNull: readsAds(channel) ? "not_measured" : "not_applicable",
            }),
          },
          {
            label: "Margin after fees and ads",
            value: display(row.marginPaise, { format: formatInrCompact, whenNull: "not_measured" }),
            loss: row.marginPaise !== null && row.marginPaise < 0,
          },
          { label: "Stock-outs", value: display(row.stockOuts, { format: formatCount, whenNull: "not_measured" }) },
          { label: "Last data", value: display(last, { format: formatLocalDate, whenNull: "not_measured" }) },
        ],
      },
    ];
  });
}

export type ChannelProductView = {
  readonly key: string;
  readonly channel: string;
  readonly title: string;
  readonly units: string;
  readonly revenue: string;
  readonly fees: Display;
  readonly adSpend: Display;
  readonly margin: Display;
  readonly loss: boolean;
};

export function channelProductRows(rows: readonly ChannelProduct[]): ChannelProductView[] {
  return rows.map((row) => ({
    key: `${row.channel}-${row.productId}`,
    channel: channelName(row.channel),
    title: row.title,
    units: formatCount(row.units),
    revenue: formatInrCell(row.revenuePaise),
    fees: isMarketplace(row.channel) ? inr(row.feesPaise) : { kind: "absent", reason: "not_applicable" },
    adSpend: inr(row.adSpendPaise),
    margin: display(row.marginPaise, {
      format: formatInrCell,
      whenNull: row.costPaise === null ? "not_set" : "not_measured",
    }),
    loss: row.marginPaise !== null && row.marginPaise < 0,
  }));
}

export type AdRowView = {
  readonly key: string;
  readonly channel: string;
  readonly name: string;
  readonly spend: string;
  readonly clicks: string;
  readonly sales: string;
  readonly acos: Display;
};

const PERCENT = 100;

export function adRows(rows: readonly MarketplaceAd[]): AdRowView[] {
  return rows.map((row) => ({
    key: `${row.platform}-${row.campaignId}`,
    channel: channelName(AD_CHANNEL[row.platform]),
    name: row.name,
    spend: formatInrCell(row.spendPaise),
    clicks: formatCount(row.clicks),
    sales: formatInrCell(row.salesPaise),
    acos:
      row.salesPaise === 0
        ? { kind: "absent", reason: "not_applicable" }
        : { kind: "shown", text: `${Math.round((row.spendPaise / row.salesPaise) * PERCENT)}%` },
  }));
}

export function adsFor(channel: MarketplaceChannel, rows: readonly MarketplaceAd[]): MarketplaceAd[] {
  return rows.filter((row) => AD_CHANNEL[row.platform] === channel);
}

const PRICE_GAP = 0.1;

export type ListingRowView = {
  readonly key: string;
  readonly channel: string;
  readonly title: string;
  readonly channelId: string;
  readonly price: string;
  readonly stock: Display;
  readonly status: string;
  readonly issues: string;
};

const STATUS_WORDS: Readonly<Record<ListingRow["status"], string>> = {
  active: "Active",
  inactive: "Inactive",
  suppressed: "Suppressed",
  out_of_stock: "Out of stock",
};

function listingIssues(row: ListingRow): string {
  const gap = row.sitePricePaise === 0 ? 0 : Math.abs(row.sitePricePaise - row.pricePaise) / row.sitePricePaise;
  const issues = [
    row.status === "active" ? null : STATUS_WORDS[row.status],
    row.stock === 0 && row.status !== "out_of_stock" ? "No stock" : null,
    gap > PRICE_GAP ? `Price ${Math.round(gap * PERCENT)}% off the site price` : null,
    row.imageCount !== null && row.imageCount < 2 ? "Fewer than 2 images" : null,
  ].filter((issue) => issue !== null);
  return issues.length === 0 ? "None" : issues.join(", ");
}

export function listingRows(rows: readonly ListingRow[]): ListingRowView[] {
  return rows.map((row) => ({
    key: `${row.channel}-${row.productId}`,
    channel: channelName(row.channel),
    title: row.title,
    channelId: row.channelProductId,
    price: formatInrCell(row.pricePaise),
    stock: display(row.stock, { format: formatCount, whenNull: "not_measured" }),
    status: STATUS_WORDS[row.status],
    issues: listingIssues(row),
  }));
}

export type ImportRowView = {
  readonly key: string;
  readonly channel: string;
  readonly report: string;
  readonly period: string;
  readonly result: string;
  readonly rejected: boolean;
  readonly rows: string;
};

export function periodLabel(from: string, toExclusive: string): string {
  const last = addDays(toExclusive, -1);
  return from === last ? formatLocalDate(from) : `${formatLocalDate(from)} to ${formatLocalDate(last)}`;
}

export function importRows(rows: readonly ReportImportRow[]): ImportRowView[] {
  return rows.map((row) => ({
    key: row.importId,
    channel: channelName(row.channel),
    report: row.reportType,
    period: periodLabel(row.periodFrom, row.periodTo),
    result: row.state === "imported" ? "Imported" : "Rejected",
    rejected: row.state === "rejected",
    rows:
      row.state === "imported"
        ? `${formatCount(row.rowsRead)} read`
        : `${formatCount(row.rowsRejected)} of ${formatCount(row.rowsRead)} rejected`,
  }));
}

export type MissingPeriod = {
  readonly key: string;
  readonly channel: string;
  readonly report: string;
  readonly period: string;
};

export function missingPeriods(rows: readonly ImportedPeriod[], today: string): MissingPeriod[] {
  const sorted = rows.toSorted((a, b) => a.periodFrom.localeCompare(b.periodFrom));
  const keys = [...new Set(sorted.map((row) => `${row.channel}:${row.reportType}`))];
  return keys.flatMap((key) => {
    const group = sorted.filter((row) => `${row.channel}:${row.reportType}` === key);
    return group.flatMap((row, at) => {
      const covered = newest(group.slice(0, at + 1).map((earlier) => earlier.periodTo)) ?? row.periodTo;
      const next = group[at + 1]?.periodFrom ?? today;
      if (next <= covered) return [];
      return [
        {
          key: `${key}:${covered}`,
          channel: channelName(row.channel),
          report: row.reportType,
          period: periodLabel(covered, next),
        },
      ];
    });
  });
}

export type ChannelKpi = { readonly label: string; readonly value: Display; readonly hint: string };

function compact(value: number | null, whenNull: "not_measured" | "not_connected" | "not_applicable"): Display {
  return display(value, { format: formatInrCompact, whenNull });
}

function readsAds(channel: MarketplaceChannel): boolean {
  return channel === "amazon" || channel === "flipkart";
}

export function channelKpis(
  row: ChannelMix | undefined,
  scope: { readonly channel: MarketplaceChannel; readonly window: string },
): ChannelKpi[] {
  const name = channelName(scope.channel);
  return [
    {
      label: "Sales",
      value: compact(row?.revenuePaise ?? null, "not_measured"),
      hint: `${name} orders ${scope.window}, after discounts.`,
    },
    {
      label: "Fees",
      value: compact(row?.feesPaise ?? null, "not_measured"),
      hint: `Commission, fixed, shipping and returns fees ${name} charged, ${scope.window}.`,
    },
    {
      label: "Ad spend",
      value: compact(row?.adSpendPaise ?? null, readsAds(scope.channel) ? "not_measured" : "not_applicable"),
      hint: `Spend on ${name} ads, ${scope.window}.`,
    },
    {
      label: "Margin after fees and ads",
      value: compact(row?.marginPaise ?? null, "not_measured"),
      hint: readsAds(scope.channel)
        ? `Sales minus cost price, ${name} fees and ${name} ad spend, ${scope.window}.`
        : `Sales minus cost price and ${name} fees, ${scope.window}. ${name} ads are not read, so no ad spend is taken off.`,
    },
  ];
}

function acosOf(
  spend: number | null,
  scope: { readonly sales: number | null; readonly noAds: "not_measured" | "not_connected" },
): Display {
  if (spend === null || scope.sales === null) return { kind: "absent", reason: scope.noAds };
  if (scope.sales === 0) return { kind: "absent", reason: "not_applicable" };
  return { kind: "shown", text: `${Math.round((spend / scope.sales) * PERCENT)}%` };
}

export function attributedKpis(
  row: ChannelMix | undefined,
  scope: { readonly channel: MarketplaceChannel; readonly ads: readonly MarketplaceAd[]; readonly window: string },
): ChannelKpi[] {
  const name = channelName(scope.channel);
  const ads = adsFor(scope.channel, scope.ads);
  const spend = ads.length === 0 ? null : ads.reduce((sum, ad) => sum + ad.spendPaise, 0);
  const sales = ads.length === 0 ? null : ads.reduce((sum, ad) => sum + ad.salesPaise, 0);
  const noAds = readsAds(scope.channel) ? "not_measured" : "not_connected";
  const acos = acosOf(spend, { sales, noAds });
  return [
    {
      label: "Sales",
      value: compact(row?.revenuePaise ?? null, "not_measured"),
      hint: `${name} orders ${scope.window}. They are never matched to Shopify orders.`,
    },
    { label: "Ad spend", value: compact(spend, noAds), hint: `Spend on ${name} ads, ${scope.window}.` },
    {
      label: "Ad sales",
      value: compact(sales, noAds),
      hint: `Attributed by the marketplace: sales ${name} credits to its own ads, ${scope.window}.`,
    },
    { label: "ACoS", value: acos, hint: "Ad spend divided by ad sales attributed by the marketplace." },
  ];
}
