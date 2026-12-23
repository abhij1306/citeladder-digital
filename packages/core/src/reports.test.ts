import { describe, expect, it } from "vitest";
import { LIMITS } from "./limits.ts";
import { agencyChangeSchema, printable, reportChangeSchema } from "./reports.ts";

describe("printable", () => {
  it.each([
    "₹9.6L, up 18% on October",
    "नवंबर में बिक्री बढ़ी।",
    "क्\u200dष",
    "Käse & Šimon (new)\nline two",
    "₹1,200 × 2 = ₹2,400",
  ])("accepts %j", (text) => expect(printable(text)).toBe(true));

  it.each(["Great month 🎉", "தமிழ்", "谢谢", "tab\there", "٣ orders", "a\u0e31", "ƒ", "2\u3000400"])(
    "refuses %j, which the PDF fonts cannot show",
    (text) => expect(printable(text)).toBe(false),
  );
});

describe("reportChangeSchema", () => {
  const save = (summary: string) => reportChangeSchema.safeParse({ kind: "save", summary, hidden: [] });

  it("trims the summary and keeps its line breaks", () => {
    expect(save(" One\r\nTwo ")).toMatchObject({ data: { summary: "One\nTwo" } });
  });

  it("joins an accent typed as a separate character", () => {
    expect(save("Cafe\u0301")).toMatchObject({ data: { summary: "Café" } });
  });

  it("refuses a summary over the limit", () => {
    expect(save("a".repeat(LIMITS.reportSummaryChars)).success).toBe(true);
    expect(save("a".repeat(LIMITS.reportSummaryChars + 1)).success).toBe(false);
  });
});

describe("agencyChangeSchema", () => {
  it("needs a name and a logo that is base64 within the limit", () => {
    const change = { name: "Agency", contact: "", logo: { kind: "keep" } };
    const logo = (bytes: number) => ({ kind: "set", base64: Buffer.alloc(bytes).toString("base64") });
    expect(agencyChangeSchema.safeParse(change).success).toBe(true);
    expect(agencyChangeSchema.safeParse({ ...change, name: "  " }).success).toBe(false);
    expect(agencyChangeSchema.safeParse({ ...change, logo: logo(LIMITS.agencyLogoBytes) }).success).toBe(true);
    expect(agencyChangeSchema.safeParse({ ...change, logo: logo(LIMITS.agencyLogoBytes + 9) }).success).toBe(false);
    expect(agencyChangeSchema.safeParse({ ...change, logo: { kind: "set", base64: "<svg>" } }).success).toBe(false);
  });
});
