import { COPY_FIELDS, LIMITS } from "@citeladder/core";
import type { AdAssetRow, DraftCampaign } from "@citeladder/db";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AD_SHEET_COLUMNS, adSetRows, adSheetTemplate, parseAdSheet, sheetItemId, sheetVisuals } from "./ad-sheet";

const campaigns: readonly DraftCampaign[] = [
  { ref: "meta:101", name: "Cotton summer", utmCampaign: "cotton" },
  { ref: "meta:102", name: "Bedsheets", utmCampaign: null },
  { ref: "meta:103", name: "Twin", utmCampaign: null },
  { ref: "meta:104", name: "Twin", utmCampaign: null },
];

function asset(id: string, change: Partial<AdAssetRow> = {}): AdAssetRow {
  return {
    id,
    kind: "image",
    storageRef: `ad-assets/demo/${id}.png`,
    origin: "upload",
    model: null,
    prompt: null,
    accepted: true,
    discarded: false,
    fileName: `${id}.png`,
    hasCover: false,
    ...change,
  };
}

const assets = [
  asset("quilt"),
  asset("reel", { kind: "video", fileName: "reel.mp4", hasCover: true }),
  asset("raw", { kind: "video", fileName: "raw.mp4" }),
  asset("same-1", { fileName: "same.png" }),
  asset("same-2", { fileName: "same.png" }),
  asset("gone", { discarded: true, accepted: false }),
];
const context = { campaigns, visuals: sheetVisuals(assets) };
const HEAD = AD_SHEET_COLUMNS.join(",");
const good = "Cotton summer,meta:201,quilt.png,Soft cotton,Sleep cooler,Free delivery,https://shop.example/p";

function messages(...rows: readonly string[]): readonly string[] {
  const sheet = parseAdSheet([HEAD, ...rows].join("\n"), context);
  return sheet.kind === "rejected" ? sheet.problems.map((problem) => problem.message) : [];
}

describe("parseAdSheet", () => {
  it("reads one ad for each row, by campaign name or id and visual file name or number", () => {
    const sheet = parseAdSheet(
      [
        "\uFEFFURL,Ad Set,Campaign,Visual,Headline,Primary text,Description,Notes",
        'https://shop.example/p,meta:201,cotton SUMMER,QUILT.png,Sleep cooler,"Soft, light\nand cool",Free delivery,x',
        "https://shop.example/p,202,meta:102,Visual 2,'-20% today,Soft cotton,Free delivery,",
      ].join("\r\n"),
      context,
    );
    expect(sheet).toEqual({
      kind: "parsed",
      ads: [
        {
          row: 2,
          campaignRef: "meta:101",
          adSetRef: "meta:201",
          assetId: "quilt",
          primary_text: "Soft, light\nand cool",
          headline: "Sleep cooler",
          description: "Free delivery",
          url: "https://shop.example/p",
        },
        expect.objectContaining({
          row: 3,
          campaignRef: "meta:102",
          adSetRef: "meta:202",
          assetId: "reel",
          headline: "-20% today",
        }),
      ],
    });
  });

  it("lists every problem of every row at once", () => {
    expect(messages(good, "Nope,1.2E+17,lost.png,,Sleep cooler,Free delivery,shop.example")).toEqual([
      `Row 3: campaign "Nope" is not one of this client's Meta campaigns.`,
      `Row 3: ad_set "1.2E+17" was rounded by the spreadsheet. Write it as meta: and then the full id.`,
      `Row 3: visual "lost.png" is not an accepted visual in this draft. Upload it first.`,
      "Row 3: primary_text is empty.",
      `Row 3: url "shop.example" is not a full web address, starting with https://.`,
    ]);
  });

  it.each([
    ["Twin,meta:201,quilt.png,a,b,c,https://x.example", "2 campaigns are named"],
    ["Bedsheets,meta:201,same.png,a,b,c,https://x.example", "2 visuals are named"],
    ["Bedsheets,meta:201,raw.mp4,a,b,c,https://x.example", "a video with no cover image"],
    ["Bedsheets,meta:201,gone.png,a,b,c,https://x.example", "not an accepted visual"],
    [`Bedsheets,meta:201,quilt.png,a,${"h".repeat(61)},c,https://x.example`, "Headline has 61 characters"],
    ["Bedsheets,meta:201,quilt.png,a,b,c,javascript:alert(1)", "not a full web address"],
  ])("refuses %s", (row, message) => {
    expect(messages(row)).toEqual([expect.stringContaining(message)]);
  });

  it("refuses a repeated ad and an ad set under two campaigns", () => {
    expect(messages(good, good, good.replace("Cotton summer", "Bedsheets").replace("Soft", "Light"))).toEqual([
      "Row 3: the same ad is already on row 2.",
      "Row 4: ad set meta:201 has a different campaign on row 2.",
    ]);
  });

  it("refuses a sheet it cannot trust", () => {
    expect(messages()).toEqual(["The sheet has no ads. Add one row for each ad."]);
    expect(messages(good.replace("Soft", "Caf\uFFFD"))[0]).toContain("CSV UTF-8");
    expect(messages(...Array.from({ length: LIMITS.adDraftItems + 1 }, () => good))[0]).toContain("at most 100");
    expect(parseAdSheet("campaign,visual\na,b", context)).toMatchObject({
      problems: [{ message: expect.stringContaining("Missing: ad_set, primary_text") }],
    });
    const many = messages(...Array.from({ length: 30 }, () => ",,,,,,"), ...Array.from({ length: 30 }, () => "x"));
    expect(many).toHaveLength(LIMITS.adSheetErrorsShown + 1);
    expect(many.at(-1)).toContain("more problems are not shown");
  });
});

describe("adSheetTemplate", () => {
  it("has a row for each visual that reads back as the same ads", () => {
    const variant = { text: "Soft cotton", note: null };
    const copy = { primary_text: [variant], headline: [{ text: "=Cool", note: null }], description: [variant] };
    const draft = { campaignRef: "meta:101", adSetRef: "meta:201", assets, copy };
    const csv = adSheetTemplate({ draft, campaigns, url: "https://shop.example/p" });
    const kept = csv.split("\r\n").filter((line) => !line.includes("raw.mp4"));
    const sheet = parseAdSheet(kept.join("\r\n"), context);
    expect(sheet.kind === "parsed" ? sheet.ads.map((ad) => [ad.assetId, ad.headline]) : sheet).toEqual([
      ["quilt", "=Cool"],
      ["reel", "=Cool"],
      ["same-1", "=Cool"],
      ["same-2", "=Cool"],
    ]);
    expect(csv.split("\r\n")[0]?.split(",")).toEqual(expect.arrayContaining([...COPY_FIELDS]));
  });
});

describe("adSetRows", () => {
  it("counts the ads of each ad set and keeps its first row", () => {
    const sheet = parseAdSheet(
      [HEAD, good, good.replace("201", "202"), good.replace("Soft", "Light")].join("\n"),
      context,
    );
    expect(sheet.kind === "parsed" ? adSetRows(sheet.ads) : sheet).toEqual([
      { campaign: "meta:101", ad_set: "meta:201", ads: 2, row: 2 },
      { campaign: "meta:101", ad_set: "meta:202", ads: 1, row: 3 },
    ]);
  });
});

describe("sheetItemId", () => {
  const sheet = { importId: "0a5d1b8e-1111-4c55-8f3e-2a8d4f1c7e90", csv: "campaign,ad_set", row: 2 };

  it("gives a repeated upload the same ids, and any other upload, sheet or row a new one", () => {
    const id = sheetItemId(sheet);
    expect(z.uuid().safeParse(id).success).toBe(true);
    expect(sheetItemId({ ...sheet })).toBe(id);
    const others = [
      sheetItemId({ ...sheet, row: 3 }),
      sheetItemId({ ...sheet, csv: "campaign,ad_set,visual" }),
      sheetItemId({ ...sheet, importId: "0a5d1b8e-2222-4c55-8f3e-2a8d4f1c7e90" }),
    ];
    expect(new Set([id, ...others]).size).toBe(4);
  });
});
