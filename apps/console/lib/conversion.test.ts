import { LEAD_GOAL, STORE_GOAL, type LandingDevice, type LandingEvent } from "@citeladder/core";
import type { ConversionData } from "@citeladder/db";
import { describe, expect, it } from "vitest";
import { conversionView } from "./conversion";

function counts(device: LandingDevice, values: Partial<Record<LandingEvent, number>>) {
  return Object.entries(values).map(([event, sessions]) => ({ device, event: event as LandingEvent, sessions }));
}

const data: ConversionData = {
  connected: true,
  seen: new Set(["session", "view_item", "add_to_cart", "begin_checkout", "purchase"]),
  coverage: { firstDay: "2026-11-01", lastDay: "2026-11-30", days: 30 },
  counts: [
    ...counts("mobile", { session: 8_000, view_item: 5_000, add_to_cart: 900, begin_checkout: 500, purchase: 160 }),
    ...counts("desktop", { session: 2_000, view_item: 1_300, add_to_cart: 300, begin_checkout: 200, purchase: 100 }),
  ],
  pages: [
    { page: "/products/weak", sessions: 3_000, conversions: 20 },
    { page: "/products/usual", sessions: 2_000, conversions: 55 },
    { page: "/products/tiny", sessions: 20, conversions: 3 },
  ],
  pageCount: 3,
  orders: 300,
};
const input = { goal: STORE_GOAL, periodDays: 30 };

describe("conversion view", () => {
  it("shows each step against visits and the step before, and names the biggest loss after the first step", () => {
    const view = conversionView(data, input);
    expect(view.rate).toEqual({ kind: "shown", text: "2.60%" });
    expect(view.steps.map((step) => step.ofPrevious)).toEqual([
      { kind: "absent", reason: "not_applicable" },
      { kind: "shown", text: "63.0%" },
      { kind: "shown", text: "19.0%" },
      { kind: "shown", text: "58.3%" },
      { kind: "shown", text: "37.1%" },
    ]);
    expect(view.steps.filter((step) => step.biggestLoss).map((step) => step.key)).toEqual(["add_to_cart"]);
    expect(view.deviceNote).toContain("Mobile converts worse than desktop: 2.00% of mobile visits against 5.00%");
  });

  it("flags a page only when the gap is larger than chance and says when there are too few visits", () => {
    expect(conversionView(data, input).pages.map((page) => page.verdict)).toEqual(["below", "usual", "few"]);
  });

  it("keeps an event GA4 never sent as not measured instead of zero", () => {
    const seen = new Set<LandingEvent>(["session", "view_item", "purchase"]);
    const view = conversionView({ ...data, seen }, input);
    expect(view.steps[2]?.sessions).toEqual({ kind: "absent", reason: "not_measured" });
    expect(view.steps[4]?.ofPrevious).toEqual({ kind: "absent", reason: "not_measured" });
    expect(view.headline).toBeNull();
    expect(view.steps.some((step) => step.biggestLoss)).toBe(false);
    expect(view.notes[0]).toContain("add_to_cart, begin_checkout");
  });

  it("does not blame small traffic when the conversion itself was never measured", () => {
    const view = conversionView({ ...data, seen: new Set<LandingEvent>(["session"]) }, input);
    expect(view.pages.map((page) => page.verdict)).toEqual(["unmeasured", "unmeasured", "unmeasured"]);
    expect(view.rate).toEqual({ kind: "absent", reason: "not_measured" });
  });

  it("says how many days the data covers and how GA4 compares with the orders", () => {
    const partial = { firstDay: "2026-11-20", lastDay: "2026-11-30", days: 11 };
    const { notes } = conversionView({ ...data, coverage: partial }, input);
    expect(notes[0]).toContain("covers 11 of 30 days");
    expect(notes[1]).toContain("260 visits with a purchase; Shopify has 300 counted orders");
  });

  it("names the enquiry of a lead generation client with the right article", () => {
    const leads: ConversionData = {
      ...data,
      seen: new Set(["session", "form_start", "generate_lead"]),
      counts: [
        ...counts("mobile", { session: 8_000, form_start: 900, generate_lead: 160 }),
        ...counts("desktop", { session: 2_000, form_start: 300, generate_lead: 100 }),
      ],
    };
    const view = conversionView(leads, { ...input, goal: LEAD_GOAL });
    expect(view.deviceNote).toContain("end in an enquiry");
    expect(view.headline).toContain('do not reach "sent an enquiry"');
  });
});
