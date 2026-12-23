import type { LeadBoard, LeadKpis } from "@citeladder/db";
import { describe, expect, it } from "vitest";
import { insightWindow } from "./insights";
import { costPer, leadsView, valueNote } from "./leads";

const window = insightWindow("2026-11", { today: "2026-12-04", timeZone: "Asia/Kolkata" });

const kpis: LeadKpis = {
  leads: 40,
  qualified: 12,
  customers: 4,
  valuedCustomers: 3,
  revenuePaise: 90_000_000,
  pricedLeads: 30,
  pricedQualified: 10,
  pricedCustomers: 0,
  spendPaise: 9_000_000,
  costPerLeadPaise: 300_000,
  costPerQualifiedLeadPaise: 900_000,
  costPerCustomerPaise: null,
  claimedLeads: 50,
  adLeads: 28,
  overClaimedLeads: 22,
};

const none = { leads: 0, qualified: 0, customers: 0, valuedCustomers: 0, revenuePaise: null };

const board: LeadBoard = {
  hasLeads: true,
  kpis,
  stages: [
    { stage: "new", leads: 28 },
    { stage: "won", leads: 4 },
  ],
  channels: [
    {
      kind: "channel",
      source: "meta_ads",
      spendPaise: 6_000_000,
      claimedLeads: 30.4,
      leads: 20,
      qualified: 6,
      customers: 2,
      valuedCustomers: 0,
      revenuePaise: null,
    },
    { kind: "channel", source: "email", spendPaise: null, claimedLeads: null, ...none, leads: 2 },
    { kind: "unmatched", source: "direct", ...none, leads: 3 },
    { kind: "unmatched", source: "offline", ...none, leads: 7 },
  ],
  campaigns: [],
};

describe("leadsView", () => {
  const view = leadsView(board, window);

  it("prices leads and leaves a cost with no outcome as not applicable", () => {
    expect(view.kpis.map((kpi) => [kpi.label, kpi.value])).toEqual([
      ["Leads", { kind: "shown", text: "40" }],
      ["Cost per lead", { kind: "shown", text: "₹3,000" }],
      ["Cost per qualified lead", { kind: "shown", text: "₹9,000" }],
      ["Cost per customer", { kind: "absent", reason: "not_applicable" }],
    ]);
  });

  it("says how many leads the cost covers and that recent leads may still move", () => {
    expect(view.kpis[1]?.hint).toContain("covers 30 of 40 leads");
    expect(view.kpis[2]?.hint).toContain("Recent leads may still qualify");
  });

  it("rounds claims and never turns a missing value into zero", () => {
    expect(view.channels[0]?.figures).toMatchObject({
      claimed: { kind: "shown", text: "30" },
      revenue: { kind: "absent", reason: "not_set" },
      costPerLead: { kind: "shown", text: "₹3,000" },
    });
    expect(view.channels[1]?.figures).toMatchObject({
      spend: { kind: "absent", reason: "not_applicable" },
      claimed: { kind: "absent", reason: "not_applicable" },
      costPerLead: { kind: "absent", reason: "not_applicable" },
      revenue: { kind: "absent", reason: "not_applicable" },
    });
  });

  it("lists leads with no channel by size", () => {
    expect(view.unmatched).toEqual({
      total: 10,
      rows: [
        { key: "offline", label: "Offline: walk-ins, calls and events", leads: "7" },
        { key: "direct", label: "Direct", leads: "3" },
      ],
    });
  });

  it("states how many customers the revenue covers", () => {
    expect(valueNote(kpis)).toContain("3 of 4");
    expect(valueNote({ ...kpis, customers: 0, valuedCustomers: 0 })).toBe("No customers yet from these leads.");
  });

  it("gives no cost without spend or without outcomes", () => {
    expect([costPer(null, 3), costPer(900, 0), costPer(1000, 3)]).toEqual([null, null, 333]);
  });
});
