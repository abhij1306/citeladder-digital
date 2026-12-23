import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import type { ReportWork } from "@citeladder/core";
import { describe, expect, it } from "vitest";
import { reportPdf, type ReportPaper } from "./report-pdf";
import type { ReportView } from "./reports";

const CONSOLE_ROOT = fileURLToPath(new URL("..", import.meta.url));
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

const view: ReportView = {
  title: "November 2026",
  covers: "November 2026",
  previousName: "October 2026",
  figures: [],
  counted: "Orders",
  channels: [],
  notes: [],
  missing: [],
  done: [],
  next: [],
};

const paper: ReportPaper = {
  clientName: "Demo",
  agency: null,
  summary: "नवंबर में बिक्री बढ़ी। ₹9.6L",
  takenOn: "2026-12-02",
  sample: false,
  view,
};

function work(count: number): ReportWork[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `item-${index}`,
    title: `Work ${index}`,
    on: "2026-11-20",
    result: "Finished.",
  }));
}

function pages(pdf: Buffer): number {
  return pdf.toString("latin1").match(/\/Type \/Page\b/g)?.length ?? 0;
}

function drawn(pdf: Buffer): string[] {
  const text = pdf.toString("latin1");
  return [...text.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)].flatMap(([, body]) => {
    try {
      return [inflateSync(Buffer.from(body ?? "", "latin1")).toString("latin1")];
    } catch {
      return [];
    }
  });
}

describe("reportPdf", () => {
  it("renders a report with no agency, goals, channels or work", async () => {
    const pdf = await reportPdf(paper, CONSOLE_ROOT);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pages(pdf)).toBe(1);
  });

  it("says where results came from when no channel is credited", async () => {
    const plain = drawn(await reportPdf(paper, CONSOLE_ROOT)).join("");
    const noted = await reportPdf(
      { ...paper, view: { ...view, notes: ["12 orders came without a link."] } },
      CONSOLE_ROOT,
    );
    expect(drawn(noted).join("").length).toBeGreaterThan(plain.length);
  });

  it("prints the logo and carries on over as many pages as the work needs", async () => {
    const agency = { name: "Agency", contact: "agency.example", logo: { type: "image/png", bytes: PNG } } as const;
    const long = { ...view, done: work(12), next: work(12) };
    const pdf = await reportPdf({ ...paper, agency, view: long }, CONSOLE_ROOT);
    expect(pages(pdf)).toBe(2);
    expect(pdf.toString("latin1")).toContain("/Subtype /Image");
    expect(drawn(pdf).length).toBeGreaterThan(2);
  });
});
