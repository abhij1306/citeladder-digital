import type { ClientOverview } from "@citeladder/db";
import { describe, expect, it } from "vitest";
import { clientRows } from "./client-overview";

const KPIS = {
  orders: 10,
  matchedOrders: 5,
  matchedRevenuePaise: 12_000_000,
  spendPaise: 3_000_000,
  returnOnSpend: 4,
  newContacts: 0,
};

const LEADS = {
  leads: 0,
  qualified: 0,
  customers: 0,
  valuedCustomers: 0,
  revenuePaise: null,
  channelLeads: 0,
  channelQualified: 0,
  channelCustomers: 0,
  spendPaise: null,
  costPerLeadPaise: null,
  costPerQualifiedLeadPaise: null,
  costPerCustomerPaise: null,
  claimedLeads: null,
  adLeads: 0,
  overClaimedLeads: null,
};

const SELLING = {
  model: "ecommerce",
  hasOrders: true,
  kpis: KPIS,
  previous: { ...KPIS, matchedRevenuePaise: 10_000_000 },
} as const;

function overview(clientId: string, over: Partial<ClientOverview> = {}): ClientOverview {
  return {
    clientId,
    results: SELLING,
    adsThrough: "2026-11-30",
    highPriority: 0,
    brokenConnections: 0,
    ...over,
  };
}

const client = (id: string) => ({ id, name: id, open: 2 });

describe("clientRows", () => {
  it("puts broken connections first, then high-priority Actions, then the name", () => {
    const rows = clientRows(
      [client("a"), client("b"), client("c"), client("d")],
      [overview("a"), overview("b", { highPriority: 3 }), overview("c", { brokenConnections: 1 }), overview("d")],
    );
    expect(rows.map((row) => [row.id, row.status.word])).toEqual([
      ["c", "1 connection down"],
      ["b", "3 high priority"],
      ["a", "Nothing urgent"],
      ["d", "Nothing urgent"],
    ]);
  });

  it("shows revenue with its change, spend and return", () => {
    expect(clientRows([client("a")], [overview("a")])[0]).toMatchObject({
      result: { kind: "shown", text: "₹1.2L" },
      change: { trend: "up", good: true, text: "20%" },
      efficiency: { kind: "shown", text: "4.0×" },
      open: 2,
    });
  });

  it("says a client without data is not measured, never zero", () => {
    const [row] = clientRows(
      [client("a")],
      [
        overview("a", {
          results: {
            ...SELLING,
            hasOrders: false,
            kpis: { ...KPIS, matchedRevenuePaise: 0, spendPaise: null, returnOnSpend: null },
          },
          adsThrough: null,
        }),
      ],
    );
    const absent = { kind: "absent", reason: "not_measured" };
    expect(row).toMatchObject({ result: absent, spend: absent, efficiency: absent, adsThrough: absent });
    expect(row?.change).toBeUndefined();
    expect(row?.status.word).toBe("No orders yet");
  });

  it("names high-priority Actions before missing data, matching the order of the rows", () => {
    const [row] = clientRows(
      [client("a")],
      [overview("a", { highPriority: 2, results: { ...SELLING, hasOrders: false } })],
    );
    expect(row?.status.word).toBe("2 high priority");
  });

  it("shows leads and cost per lead for a lead generation client", () => {
    const kpis = { ...LEADS, leads: 120, spendPaise: 6_000_000, costPerLeadPaise: 50_000 };
    const [row] = clientRows(
      [client("a")],
      [overview("a", { results: { model: "lead_gen", hasLeads: true, kpis, previous: { ...LEADS, leads: 100 } } })],
    );
    expect(row).toMatchObject({
      result: { kind: "shown", text: "120 leads" },
      change: { trend: "up", text: "20%" },
      efficiency: { kind: "shown", text: "₹500 a lead" },
      status: { word: "Nothing urgent" },
    });
  });

  it("says leads are not measured when nothing has arrived, never zero", () => {
    const [row] = clientRows(
      [client("a")],
      [overview("a", { results: { model: "lead_gen", hasLeads: false, kpis: LEADS, previous: LEADS } })],
    );
    const absent = { kind: "absent", reason: "not_measured" };
    expect(row).toMatchObject({
      result: absent,
      spend: absent,
      efficiency: absent,
      status: { word: "No leads yet" },
    });
  });
});
