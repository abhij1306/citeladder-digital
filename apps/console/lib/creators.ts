import {
  adRights,
  CREATOR_PLATFORM_NAMES,
  DELIVERABLE_NAMES,
  display,
  formatInrCell,
  formatLocalDate,
  isLate,
  type AdRights,
  type CreatorCampaignKind,
  type CreatorPayment,
  type DeliverableStatus,
  type Display,
  type UsageRights,
} from "@citeladder/core";
import type { BookingRow, CreatorBoard, CreatorCampaignRow, DeliverableRow } from "@citeladder/db";
import { rangeLabel } from "./date-labels";
import { formatCount, formatTimes } from "./insights";

export const CAMPAIGN_KIND_NAMES: Readonly<Record<CreatorCampaignKind, string>> = {
  influencer: "Influencer",
  ugc: "UGC",
};

export const PAYMENT_NAMES: Readonly<Record<CreatorPayment, string>> = {
  agreed: "Agreed",
  invoiced: "Invoiced",
  paid: "Paid",
};

export const DELIVERABLE_STATUS_VIEW = {
  due: { tone: "neutral", word: "Due" },
  submitted: { tone: "info", word: "To approve" },
  changes_requested: { tone: "warning", word: "Changes requested" },
  approved: { tone: "positive", word: "Approved" },
  posted: { tone: "positive", word: "Posted" },
} as const satisfies Readonly<Record<DeliverableStatus, { readonly tone: string; readonly word: string }>>;

export const CODE_SALES_HINT =
  "Shopify orders that used a creator's code, from the campaign's first day to today. People who saw the content and bought without the code are not counted, so this is the part we can count, not the creator's whole effect.";

export const CODE_SALES_LIMIT = "Code sales are only the part we can count, not a creator's whole effect";

export type SalesView = {
  readonly orders: Display;
  readonly sales: Display;
  readonly times: Display;
};

type Money = { readonly costPaise: number; readonly codedCostPaise: number };
type Counted = { readonly orders: number; readonly revenuePaise: number };
type Tally = Money & { readonly counted: Counted | null; readonly hasCode: boolean };

export type BookingView = {
  readonly id: string;
  readonly creatorId: string;
  readonly creator: string;
  readonly handle: string;
  readonly code: string | null;
  readonly fee: string;
  readonly productCost: string;
  readonly payment: string;
  readonly sales: SalesView;
  readonly notes: readonly string[];
  readonly terms: {
    readonly feePaise: number;
    readonly productCostPaise: number;
    readonly code: string | null;
    readonly payment: CreatorPayment;
  };
};

export type DeliverableView = {
  readonly id: string;
  readonly creator: string;
  readonly what: string;
  readonly due: string;
  readonly late: boolean;
  readonly status: DeliverableStatus;
  readonly postUrl: string | null;
  readonly assetRef: string | null;
  readonly posted: string | null;
  readonly feedback: string | null;
  readonly file: { readonly kind: "image" | "video"; readonly src: string } | null;
  readonly rights: UsageRights;
  readonly ads: AdRights;
  readonly usable: boolean;
  readonly liveAds: DeliverableRow["liveAds"];
};

export type AttentionItem = { readonly key: string; readonly campaignId: string; readonly text: string };

export type CreatorView = {
  readonly id: string;
  readonly name: string;
  readonly handle: string;
  readonly platform: string;
  readonly followers: Display;
  readonly niche: Display;
  readonly campaigns: number;
  readonly cost: string;
  readonly sales: SalesView;
  readonly hasContact: boolean;
};

export type CampaignView = {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly dates: string;
  readonly creators: number;
  readonly delivered: string;
  readonly cost: string;
  readonly sales: SalesView;
};

export type Figure = { readonly label: string; readonly value: Display; readonly hint: string };

type Scope = { readonly clientId: string; readonly today: string };

function tallyOf(board: CreatorBoard, bookings: readonly BookingRow[], today: string): Tally {
  const started = new Set(board.campaigns.filter((row) => row.startsOn <= today).map((row) => row.id));
  const { sales } = board;
  const costOf = (rows: readonly BookingRow[]) =>
    rows.reduce((total, row) => total + row.feePaise + row.productCostPaise, 0);
  const coded = bookings.filter((row) => row.couponCode !== null && started.has(row.campaignId));
  const money = { costPaise: costOf(bookings), codedCostPaise: costOf(coded) };
  const hasCode = bookings.some((row) => row.couponCode !== null);
  if (sales.kind === "no_orders_synced" || coded.length === 0) return { ...money, hasCode, counted: null };
  const counted = coded.reduce(
    (total, row) => ({
      orders: total.orders + (sales.byBooking.get(row.id)?.orders ?? 0),
      revenuePaise: total.revenuePaise + (sales.byBooking.get(row.id)?.revenuePaise ?? 0),
    }),
    { orders: 0, revenuePaise: 0 },
  );
  return { ...money, hasCode, counted };
}

function salesView(board: CreatorBoard, tally: Tally): SalesView {
  const { counted, codedCostPaise } = tally;
  if (counted === null) {
    const absent = { kind: "absent", reason: absenceOf(board, tally) } as const;
    return { orders: absent, sales: absent, times: absent };
  }
  return {
    orders: { kind: "shown", text: formatCount(counted.orders) },
    sales: { kind: "shown", text: formatInrCell(counted.revenuePaise) },
    times: display(codedCostPaise === 0 ? null : counted.revenuePaise / codedCostPaise, {
      format: formatTimes,
      whenNull: "not_applicable",
    }),
  };
}

function absenceOf(board: CreatorBoard, tally: Tally) {
  if (!tally.hasCode) return "not_set" as const;
  return board.sales.kind === "no_orders_synced" ? ("not_connected" as const) : ("not_measured" as const);
}

function noun(row: DeliverableRow): string {
  return DELIVERABLE_NAMES[row.kind].toLowerCase();
}

function creatorNames(board: CreatorBoard): ReadonlyMap<string, string> {
  return new Map(board.creators.map((row) => [row.id, row.name]));
}

function bookingNotes(board: CreatorBoard, row: BookingRow): readonly string[] {
  if (board.sales.kind === "no_orders_synced" || row.couponCode === null) return [];
  const shared = board.sales.campaignCodes.get(row.couponCode);
  const matched = board.sales.byBooking.get(row.id)?.alsoMatched ?? 0;
  return [
    ...(shared === undefined
      ? []
      : [
          `${row.couponCode} is also the code of the campaign ${shared}. The same orders show in both places, so do not add them together.`,
        ]),
    ...(matched === 0
      ? []
      : [
          `${formatCount(matched)} ${row.couponCode} ${matched === 1 ? "order is" : "orders are"} also matched to another channel in Revenue truth, so do not add them together.`,
        ]),
  ];
}

type CampaignDay = { readonly campaignId: string; readonly today: string };

export function bookingViews(board: CreatorBoard, { campaignId, today }: CampaignDay): readonly BookingView[] {
  const people = new Map(board.creators.map((row) => [row.id, row]));
  return board.bookings
    .filter((row) => row.campaignId === campaignId)
    .flatMap((row) => {
      const creator = people.get(row.creatorId);
      if (creator === undefined) return [];
      return [
        {
          id: row.id,
          creatorId: row.creatorId,
          creator: creator.name,
          handle: creator.handle,
          code: row.couponCode,
          fee: formatInrCell(row.feePaise),
          productCost: formatInrCell(row.productCostPaise),
          payment: PAYMENT_NAMES[row.payment],
          sales: salesView(board, tallyOf(board, [row], today)),
          notes: bookingNotes(board, row),
          terms: {
            feePaise: row.feePaise,
            productCostPaise: row.productCostPaise,
            code: row.couponCode,
            payment: row.payment,
          },
        },
      ];
    })
    .toSorted((left, right) => left.creator.localeCompare(right.creator));
}

export function deliverableViews(
  board: CreatorBoard,
  scope: Scope & { readonly campaignId: string },
): readonly DeliverableView[] {
  const names = creatorNames(board);
  const booked = new Map(
    board.bookings.filter((row) => row.campaignId === scope.campaignId).map((row) => [row.id, row.creatorId]),
  );
  return board.deliverables
    .flatMap((row) => {
      const creatorId = booked.get(row.bookingId);
      return creatorId === undefined ? [] : [{ row, creator: names.get(creatorId) ?? "Removed creator" }];
    })
    .toSorted((left, right) => left.row.dueOn.localeCompare(right.row.dueOn))
    .map(({ row, creator }) => ({
      id: row.id,
      creator,
      what: DELIVERABLE_NAMES[row.kind],
      due: formatLocalDate(row.dueOn),
      late: isLate(row, scope.today),
      status: row.status,
      postUrl: row.postUrl,
      assetRef: row.assetRef,
      posted: row.postedOn === null ? null : formatLocalDate(row.postedOn),
      feedback: row.feedback,
      file:
        row.assetRef === null
          ? null
          : {
              kind: /\.(?:mp4|webm)$/.test(row.assetRef) ? "video" : "image",
              src: `/api/c/${scope.clientId}/creator-deliverables/${row.id}/file?v=${row.assetRef.slice(row.assetRef.lastIndexOf("/") + 1)}`,
            },
      rights: row.rights,
      ads: adRights(row.rights, scope.today),
      usable:
        row.assetRef !== null &&
        (row.status === "approved" || row.status === "posted") &&
        adRights(row.rights, scope.today).kind === "allowed",
      liveAds: row.liveAds,
    }));
}

export function rightsText(ads: AdRights): string {
  switch (ads.kind) {
    case "not_granted":
      return "Not allowed in ads";
    case "not_started":
      return `Ads from ${formatLocalDate(ads.startsOn)}`;
    case "expired":
      return `Ad rights ended ${formatLocalDate(ads.endedOn)}`;
    case "allowed":
      return ads.endsOn === null ? "Ads, no end date" : `Ads until ${formatLocalDate(ads.endsOn)}`;
    default: {
      const unreachable: never = ads;
      return unreachable;
    }
  }
}

export function liveAdsText(count: number): string {
  return count === 1 ? "1 ad was launched" : `${formatCount(count)} ads were launched`;
}

function lowerFirst(text: string): string {
  return `${text.charAt(0).toLowerCase()}${text.slice(1)}`;
}

function attentionText(
  row: DeliverableRow,
  { creator, today }: { readonly creator: string; readonly today: string },
): string | null {
  if (row.status === "submitted") return `${creator}: approve the ${noun(row)}`;
  if (isLate(row, today)) return `${creator}: the ${noun(row)} was due ${formatLocalDate(row.dueOn)}`;
  const ads = adRights(row.rights, today);
  if (row.liveAds.length > 0 && ads.kind !== "allowed") {
    return `${creator}: ${lowerFirst(rightsText(ads))} for the ${noun(row)}, but ${liveAdsText(row.liveAds.length)} with it. Pause them in Meta`;
  }
  if (ads.kind === "expired") {
    return `${creator}: ad rights for the ${noun(row)} ended ${formatLocalDate(ads.endedOn)}`;
  }
  return ads.kind === "allowed" && ads.expiring && ads.endsOn !== null
    ? `${creator}: ad rights for the ${noun(row)} end ${formatLocalDate(ads.endsOn)}`
    : null;
}

export function attention(board: CreatorBoard, today: string): readonly AttentionItem[] {
  const names = creatorNames(board);
  const bookings = new Map(board.bookings.map((row) => [row.id, row]));
  return board.deliverables.flatMap((row) => {
    const booking = bookings.get(row.bookingId);
    if (booking === undefined) return [];
    const text = attentionText(row, { creator: names.get(booking.creatorId) ?? "Removed creator", today });
    return text === null ? [] : [{ key: row.id, campaignId: booking.campaignId, text }];
  });
}

export function campaignFigures(
  board: CreatorBoard,
  { today, campaignId }: { readonly today: string; readonly campaignId?: string },
): readonly Figure[] {
  const bookings = board.bookings.filter((row) => campaignId === undefined || row.campaignId === campaignId);
  const tally = tallyOf(board, bookings, today);
  const sales = salesView(board, tally);
  return [
    {
      label: "Creator cost",
      value: { kind: "shown", text: formatInrCell(tally.costPaise) },
      hint: "Agreed fees plus the cost of products sent, for every booking, paid or not.",
    },
    { label: "Orders with a code", value: sales.orders, hint: CODE_SALES_HINT },
    { label: "Sales with a code", value: sales.sales, hint: CODE_SALES_HINT },
    {
      label: "Return from codes",
      value: sales.times,
      hint: "Sales with a code divided by the cost of the creators who have a code in a campaign that has started. Creators without a code are left out. It does not include people who bought without the code.",
    },
  ];
}

export function campaignMeta(row: CreatorCampaignRow): string {
  return `${CAMPAIGN_KIND_NAMES[row.kind]} · ${rangeLabel({ from: row.startsOn, to: row.endsOn })}`;
}

export function campaignRows(board: CreatorBoard, today: string): readonly CampaignView[] {
  return board.campaigns.map((campaign) => {
    const bookings = board.bookings.filter((row) => row.campaignId === campaign.id);
    const ids = new Set(bookings.map((row) => row.id));
    const deliverables = board.deliverables.filter((row) => ids.has(row.bookingId));
    const done = deliverables.filter((row) => row.status === "approved" || row.status === "posted").length;
    const tally = tallyOf(board, bookings, today);
    return {
      id: campaign.id,
      name: campaign.name,
      kind: CAMPAIGN_KIND_NAMES[campaign.kind],
      dates: rangeLabel({ from: campaign.startsOn, to: campaign.endsOn }),
      creators: bookings.length,
      delivered: `${done} of ${deliverables.length}`,
      cost: formatInrCell(tally.costPaise),
      sales: salesView(board, tally),
    };
  });
}

export function creatorRows(board: CreatorBoard, today: string): readonly CreatorView[] {
  return board.creators
    .filter((row) => !row.archived)
    .map((creator) => {
      const bookings = board.bookings.filter((row) => row.creatorId === creator.id);
      const tally = tallyOf(board, bookings, today);
      return {
        id: creator.id,
        name: creator.name,
        handle: creator.handle,
        platform: CREATOR_PLATFORM_NAMES[creator.platform],
        followers: display(creator.followers, { format: formatCount, whenNull: "not_set" }),
        niche: display(creator.niche, { format: (niche) => niche, whenNull: "not_set" }),
        campaigns: bookings.length,
        cost: formatInrCell(tally.costPaise),
        sales: salesView(board, tally),
        hasContact: creator.hasContact,
      };
    });
}
