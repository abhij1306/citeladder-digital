import { LIMITS } from "@citeladder/core";
import { describe, expect, it } from "vitest";
import { costTemplate, parseCostSheet, unknownProducts } from "./cost-sheet";

describe("cost sheet upload", () => {
  it("reads rupee costs into paise, skips blank costs and ignores other columns", () => {
    const sheet = parseCostSheet(
      '﻿product_id,title,cost_inr\r\n8000000101,"Zig Zag, Wreath ""Green""",4202.23\r\n8000000102,Waseme,"₹3,790"\r\n8000000103,Kelp,\r\n',
    );
    expect(sheet).toEqual({
      kind: "parsed",
      costs: [
        { row: 2, productId: "8000000101", costPaise: 420_223 },
        { row: 3, productId: "8000000102", costPaise: 379_000 },
      ],
      blank: 1,
    });
  });

  it("names each bad row and saves nothing", () => {
    const sheet = parseCostSheet("Cost_INR,Product_ID\n12.345,p1\n10,\n-4,p2\n7,p1\n");
    expect(sheet).toEqual({
      kind: "rejected",
      problems: [
        { row: 2, message: 'Row 2: cost_inr "12.345" is not a rupee amount, such as 1499 or 1499.50.' },
        { row: 3, message: "Row 3: product_id is empty." },
        { row: 4, message: 'Row 4: cost_inr "-4" is not a rupee amount, such as 1499 or 1499.50.' },
        { row: 5, message: "Row 5: product p1 is listed again (first on row 2)." },
      ],
    });
  });

  it("refuses a sheet without the two columns, without costs or with too many rows", () => {
    expect(parseCostSheet("sku,cost\nA,1\n")).toMatchObject({ kind: "rejected", problems: [{ row: 1 }] });
    expect(parseCostSheet("product_id,cost_inr\np1,\n")).toEqual({
      kind: "rejected",
      problems: [{ row: null, message: "The sheet has no costs to save. Fill in cost_inr." }],
    });
    const many = Array.from({ length: LIMITS.costSheetRows + 1 }, (_, index) => `p${index},1`).join("\n");
    expect(parseCostSheet(`product_id,cost_inr\n${many}`)).toMatchObject({
      kind: "rejected",
      problems: [{ row: null }],
    });
  });

  it("reports products the client does not have by their row", () => {
    const parsed = parseCostSheet("product_id,cost_inr\np1,1\np2,2\n");
    if (parsed.kind !== "parsed") throw new Error("expected a parsed sheet");
    expect(unknownProducts(parsed.costs, ["p2"])).toEqual([
      { row: 3, message: "Row 3: product p2 is not in this client's catalog." },
    ]);
  });

  it("writes a template that reads back to the same costs", () => {
    const template = costTemplate([
      { productId: "p1", title: 'Throw, "soft"', costPaise: 89_802 },
      { productId: "p2", title: "Rug", costPaise: null },
    ]);
    expect(template).toBe('product_id,title,cost_inr\r\np1,"Throw, ""soft""",898.02\r\np2,Rug,\r\n');
    expect(parseCostSheet(template)).toEqual({
      kind: "parsed",
      costs: [{ row: 2, productId: "p1", costPaise: 89_802 }],
      blank: 1,
    });
  });

  it("numbers rows as the spreadsheet does across blank lines and keeps titles inert", () => {
    expect(parseCostSheet("product_id,cost_inr\np1,1\n\n,2\n")).toMatchObject({
      kind: "rejected",
      problems: [{ row: 4, message: "Row 4: product_id is empty." }],
    });
    expect(costTemplate([{ productId: "p1", title: "=HYPERLINK(1)", costPaise: null }])).toBe(
      "product_id,title,cost_inr\r\np1,'=HYPERLINK(1),\r\n",
    );
  });
});
