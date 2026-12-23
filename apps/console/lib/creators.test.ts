import type { CreatorBoard } from "@citeladder/db";
import { describe, expect, it } from "vitest";
import { creatorContactBox } from "./creator-api";
import {
  attention,
  bookingViews,
  campaignFigures,
  campaignRows,
  creatorRows,
  deliverableViews,
  rightsText,
} from "./creators";

const TODAY = "2026-12-23";
const shown = (text: string) => ({ kind: "shown", text });
const absent = (reason: string) => ({ kind: "absent", reason });

const deliverable = {
  bookingId: "b-meera",
  postUrl: null,
  postedOn: null,
  assetRef: null,
  feedback: null,
  liveAds: [],
  rights: { kind: "none" },
} as const;
const ads = { kind: "paid_ads", starts_on: "2026-11-01", proof: "Contract" } as const;

const board: CreatorBoard = {
  creators: ["meera", "dev", "gone"].map((id) => ({
    id,
    name: `Creator ${id}`,
    platform: "instagram",
    handle: id,
    followers: null,
    niche: null,
    hasContact: false,
    archived: id === "gone",
  })),
  campaigns: [
    {
      id: "diwali",
      name: "Diwali",
      kind: "influencer",
      brief: "Show it.",
      productId: null,
      startsOn: "2026-11-10",
      endsOn: "2026-11-30",
    },
    {
      id: "summer",
      name: "Summer",
      kind: "ugc",
      brief: "Later.",
      productId: null,
      startsOn: "2027-03-01",
      endsOn: "2027-03-31",
    },
  ],
  bookings: [
    {
      id: "b-meera",
      campaignId: "diwali",
      creatorId: "meera",
      feePaise: 1_500_000,
      productCostPaise: 500_000,
      couponCode: "MEERA10",
      payment: "paid",
    },
    {
      id: "b-dev",
      campaignId: "diwali",
      creatorId: "dev",
      feePaise: 1_000_000,
      productCostPaise: 0,
      couponCode: null,
      payment: "agreed",
    },
    {
      id: "b-later",
      campaignId: "summer",
      creatorId: "meera",
      feePaise: 9_000_000,
      productCostPaise: 0,
      couponCode: "MEERASUMMER",
      payment: "agreed",
    },
  ],
  deliverables: [
    { ...deliverable, id: "late", kind: "reel", dueOn: "2026-12-20", status: "due" },
    { ...deliverable, id: "review", kind: "photo", dueOn: "2026-12-30", status: "submitted" },
    {
      ...deliverable,
      id: "ending",
      kind: "post",
      dueOn: "2026-11-15",
      status: "posted",
      assetRef: "creator-content/demo/one.mp4",
      rights: { ...ads, ends_on: "2026-12-31" },
    },
    { ...deliverable, id: "fine", kind: "story", dueOn: "2026-12-31", status: "due" },
  ],
  sales: {
    kind: "measured",
    byBooking: new Map([["b-meera", { orders: 12, revenuePaise: 3_000_000, alsoMatched: 2 }]]),
    campaignCodes: new Map([["MEERA10", "Diwali WhatsApp"]]),
  },
};

describe("sales by creator code", () => {
  it("divides code sales only by the cost of creators whose code has started counting", () => {
    expect(campaignFigures(board, { today: TODAY }).map((figure) => figure.value)).toEqual([
      shown("₹1.2L"),
      shown("12"),
      shown("₹30,000"),
      shown("1.5×"),
    ]);
  });

  it("keeps no code, not started and no shop apart from a real zero", () => {
    const [diwali, summer] = campaignRows(board, TODAY);
    expect(diwali?.sales.orders).toEqual(shown("12"));
    expect(summer?.sales.orders).toEqual(absent("not_measured"));
    const [dev] = bookingViews(board, { campaignId: "diwali", today: TODAY });
    expect(dev?.sales.sales).toEqual(absent("not_set"));
    const noShop: CreatorBoard = { ...board, sales: { kind: "no_orders_synced" } };
    expect(campaignRows(noShop, TODAY)[0]?.sales.orders).toEqual(absent("not_connected"));
    const quiet: CreatorBoard = {
      ...board,
      sales: { kind: "measured", byBooking: new Map(), campaignCodes: new Map() },
    };
    expect(campaignRows(quiet, TODAY)[0]?.sales).toEqual({
      orders: shown("0"),
      sales: shown("₹0"),
      times: shown("0.0×"),
    });
  });

  it("says when the same orders are also counted elsewhere", () => {
    const [, meera] = bookingViews(board, { campaignId: "diwali", today: TODAY });
    expect(meera?.notes).toEqual([
      "MEERA10 is also the code of the campaign Diwali WhatsApp. The same orders show in both places, so do not add them together.",
      "2 MEERA10 orders are also matched to another channel in Revenue truth, so do not add them together.",
    ]);
  });

  it("leaves removed creators off the list", () => {
    expect(creatorRows(board, TODAY).map((row) => row.id)).toEqual(["meera", "dev"]);
  });
});

describe("deliverables", () => {
  it("raises only late work, approvals and ending ad rights", () => {
    expect(attention(board, TODAY).map((item) => item.text)).toEqual([
      "Creator meera: the reel was due 20 Dec 2026",
      "Creator meera: approve the photo",
      "Creator meera: ad rights for the post end 31 Dec 2026",
    ]);
  });

  it("offers content for ads only with approval, a file and current rights, and flags ads that outlive them", () => {
    const [ending, late] = deliverableViews(board, { clientId: "demo", campaignId: "diwali", today: TODAY });
    expect([ending?.usable, late?.usable]).toEqual([true, false]);
    const outlived: CreatorBoard = {
      ...board,
      deliverables: board.deliverables
        .filter((row) => row.id === "ending")
        .map((row) => ({
          ...row,
          liveAds: ["one", "two"].map((itemId) => ({ itemId, draftId: "draft", headline: itemId })),
          rights: { ...ads, ends_on: "2026-12-01" },
        })),
    };
    expect(attention(outlived, TODAY).map((item) => item.text)).toEqual([
      "Creator meera: ad rights ended 1 Dec 2026 for the post, but 2 ads were launched with it. Pause them in Meta",
    ]);
    const [view] = deliverableViews(outlived, { clientId: "demo", campaignId: "diwali", today: TODAY });
    expect(view?.usable).toBe(false);
  });

  it("orders them by due date and serves files through the client's own route", () => {
    const rows = deliverableViews(board, { clientId: "demo", campaignId: "diwali", today: TODAY });
    expect(rows.map((row) => row.id)).toEqual(["ending", "late", "review", "fine"]);
    expect(rows[0]?.file).toEqual({ kind: "video", src: "/api/c/demo/creator-deliverables/ending/file?v=one.mp4" });
    expect(rows[1]?.late).toBe(true);
  });

  it("names every state of the ad permission", () => {
    expect(rightsText({ kind: "not_granted" })).toBe("Not allowed in ads");
    expect(rightsText({ kind: "expired", endedOn: "2026-12-01" })).toBe("Ad rights ended 1 Dec 2026");
    expect(rightsText({ kind: "not_started", startsOn: "2027-01-01" })).toBe("Ads from 1 Jan 2027");
    expect(rightsText({ kind: "allowed", endsOn: null, expiring: false })).toBe("Ads, no end date");
  });
});

describe("contact key", () => {
  it("turns contact details off when it is missing", () => {
    expect(creatorContactBox({})).toBeNull();
    expect(creatorContactBox({ CREATOR_CONTACT_KEY: " " })).toBeNull();
    const box = creatorContactBox({ CREATOR_CONTACT_KEY: "a-test-key-of-enough-length" });
    expect(box?.open("creator", box.seal("creator", "x"))).toBe("x");
  });
});
