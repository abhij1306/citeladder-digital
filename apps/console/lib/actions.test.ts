import { proposalSchema, measurementSchema } from "@citeladder/core";
import type { ActionBoard, ActionDetail, ActionListRow } from "@citeladder/db";
import { describe, expect, it } from "vitest";
import { approveSchema, declineSchema } from "./action-decision-schema";
import {
  boardView,
  cellText,
  evidenceMinWidth,
  evidenceTables,
  findingLabel,
  formatWhen,
  measureRows,
  proposedRows,
  tabFrom,
  timeline,
} from "./actions";

const TZ = "Asia/Kolkata";

function row(overrides: Partial<ActionListRow>): ActionListRow {
  return {
    id: crypto.randomUUID(),
    title: "Move ₹15,000 from Meta to Shopping",
    checkKey: "revenue_truth",
    skillTitle: null,
    fromAdDraft: false,
    fromPageCheck: false,
    priority: "high",
    status: "to_review",
    impactPaise: null,
    impactKind: "revenue",
    finding: "Meta claims 58 orders; 41 match Shopify.",
    ...overrides,
  };
}

const board: ActionBoard = {
  rows: [
    row({ impactPaise: 4_065_000 }),
    row({ priority: "medium", impactPaise: 2_000_000 }),
    row({ priority: "low", impactKind: "protects_spend" }),
    row({ status: "measuring" }),
    row({ status: "declined" }),
  ],
  counts: { to_review: 3, measuring: 1, declined: 1 },
  decided: { approved: 3, declined: 1 },
  verified: { count: 0, gainPaise: 0 },
  lastRunAt: new Date("2026-12-04T00:30:00Z"),
  checks: 9,
};

describe("Actions board view", () => {
  it("counts tabs, totals the open estimate and keeps unknown figures absent", () => {
    const view = boardView(board, TZ);
    expect(boardView({ ...board, rows: [row({ skillTitle: "Keyword audit" })] }, TZ).tabs[0]?.rows[0]?.check).toBe(
      "Keyword audit skill",
    );
    expect(boardView({ ...board, rows: [row({ fromAdDraft: true })] }, TZ).tabs[0]?.rows[0]?.check).toBe("Ad draft");
    expect(view.meta).toBe("Last run 4 Dec, 06:00 IST · 9 checks");
    expect(view.tabs.map((tab) => [tab.label, tab.rows.length])).toEqual([
      ["To review", 3],
      ["Approved, measuring", 1],
      ["Verified", 0],
      ["Declined", 1],
    ]);
    expect(view.kpis.map((kpi) => kpi.value)).toEqual([
      { kind: "shown", text: "3" },
      { kind: "shown", text: "+₹60,650" },
      { kind: "shown", text: "75%" },
      { kind: "absent", reason: "not_measured" },
    ]);
    expect(view.kpis[0]?.hint).toBe("1 high, 1 medium, 1 low.");
    expect(view.tabs[0]?.rows[2]?.impact).toEqual({ kind: "shown", text: "Protects spend" });
    expect(boardView({ ...board, decided: { approved: 0, declined: 0 } }, TZ).kpis[2]?.value.kind).toBe("absent");
    expect(tabFrom("declined")).toBe("declined");
    expect(tabFrom("nope")).toBe("review");
  });

  it("formats times in the client's time zone", () => {
    expect(formatWhen(new Date("2026-12-04T04:42:00Z"), TZ)).toBe("4 Dec, 10:12 IST");
  });
});

describe("Action detail view", () => {
  const detail: ActionDetail = {
    id: crypto.randomUUID(),
    checkKey: "revenue_truth",
    skillTitle: null,
    fromAdDraft: false,
    fromPageCheck: false,
    title: "Move ₹15,000",
    priority: "high",
    status: "to_review",
    impactPaise: 4_065_000,
    impactKind: "revenue",
    confidence: "medium",
    finding: "Meta over-claims.",
    createdAt: new Date("2026-12-04T00:30:00Z"),
    evidence: [
      {
        source: "sql",
        query: "select 1",
        rows: 2,
        snapshot: [{ campaign: "meta:1", spend_paise: "3800000", orders: 41 }],
      },
      { source: "meta_ads", call: "get_insights", result: { orders: 58, nested: { skip: true } } },
    ],
    reasoning: ["17 orders have no match."],
    proposal: proposalSchema.parse({
      type: "budget_shift",
      executor: "manual_google",
      from: "meta:120000001001",
      to: "google:5000001001",
      amount_paise_month: 1_500_000,
    }),
    measurement: measurementSchema.parse({
      window_days: 14,
      metric: "matched_revenue",
      query_id: "matched_rev_by_campaign",
      params: {},
      guardrail: { metric: "cpa_paise", campaign: "google:5000001001", op: ">", value: 70_000 },
    }),
    events: [
      {
        id: "e2",
        type: "edited",
        actorName: "Asha Rao",
        payload: { before: { amount_paise_month: 1_500_000 }, after: { amount_paise_month: 1_000_000 } },
        at: new Date("2026-12-04T04:42:00Z"),
      },
      { id: "e1", type: "created", actorName: null, payload: {}, at: new Date("2026-12-04T00:30:00Z") },
    ],
    campaigns: new Map([["meta:120000001001", { name: "AC blankets, summer prospecting", dailyBudgetPaise: 126_600 }]]),
  };

  it("lists the proposed change with daily budgets and the measurement plan", () => {
    expect(proposedRows(detail).map((entry) => [entry.label, entry.value])).toEqual([
      ["Moves", { kind: "shown", text: "₹15,000 a month" }],
      ["AC blankets, summer prospecting", { kind: "shown", text: "₹1,266 → ₹766 a day" }],
      ["google:5000001001", { kind: "shown", text: "+₹500 a day" }],
      ["Estimated gain", { kind: "shown", text: "+₹40,650 a month" }],
      ["Confidence", { kind: "shown", text: "Medium" }],
    ]);
    expect(measureRows(detail.measurement).map((entry) => entry.value)).toEqual([
      { kind: "shown", text: "14 days after the change" },
      { kind: "shown", text: "Matched revenue" },
      { kind: "shown", text: "Revert if CPA on google:5000001001 > ₹700" },
    ]);
  });

  it("names the sales channel of a per-channel price fix", () => {
    const proposal = proposalSchema.parse({
      type: "fix_price",
      executor: "manual_other",
      product_id: "8000000105",
      channel: "flipkart",
      current_paise: 169_900,
      target_paise: 199_900,
    });
    expect(
      proposedRows({ ...detail, proposal })
        .slice(0, 3)
        .map((entry) => [entry.label, entry.value]),
    ).toEqual([
      ["Product", { kind: "shown", text: "8000000105" }],
      ["Channel", { kind: "shown", text: "Flipkart" }],
      ["Price", { kind: "shown", text: "₹1,699 → ₹1,999" }],
    ]);
  });

  it("shows a platform result's rows, with shares as percentages and text columns left-aligned", () => {
    const [table] = evidenceTables([
      {
        source: "google_ads",
        call: "google_ads.impression_share",
        result: {
          window: { start_date: "2026-11-17", end_date: "2026-11-30" },
          campaigns: [
            {
              name: "Shopping: knitted bed cover sets",
              campaign_id: "5000001001",
              lost_budget: 0.2179,
              days_measured: 14,
            },
            { name: "Search: brand", campaign_id: "5000001002", lost_budget: null, days_measured: 14 },
          ],
        },
      },
    ]);
    expect(table?.columns).toEqual([
      { key: "name", label: "Name", numeric: false },
      { key: "campaign_id", label: "Campaign id", numeric: false },
      { key: "lost_budget", label: "Lost budget", numeric: true },
      { key: "days_measured", label: "Days measured", numeric: true },
    ]);
    expect(table?.rows[0]?.slice(1, 3)).toEqual([
      { kind: "shown", text: "5000001001" },
      { kind: "shown", text: "22%" },
    ]);
    expect(table?.rows[1]?.[2]).toEqual({ kind: "absent", reason: "not_measured" });
    expect(table?.source).toBe("Google Ads MCP (google_ads.impression_share)");
    expect(table === undefined ? null : evidenceMinWidth(table.columns)).toBe(160 + 128 + 88 + 88);
  });

  it("keeps a platform result's own figures beside its rows and formats a share column only when all of it is fractions", () => {
    const tables = evidenceTables([
      {
        source: "google_ads",
        call: "google_ads.impression_share",
        result: {
          customer_id: "1234567890",
          total_lost_budget: 0.21,
          campaigns: [
            { name: "Search: brand", lost_budget: 0.6 },
            { name: "PMax", lost_budget: 12 },
          ],
        },
      },
    ]);
    expect(tables.map((table) => table.columns.map((column) => column.key))).toEqual([
      ["customer_id", "total_lost_budget"],
      ["name", "lost_budget"],
    ]);
    expect(tables[0]?.rows[0]).toEqual([
      { kind: "shown", text: "1234567890" },
      { kind: "shown", text: "21%" },
    ]);
    expect(tables[1]?.rows.map((row) => row[1])).toEqual([
      { kind: "shown", text: "0.6" },
      { kind: "shown", text: "12" },
    ]);
    expect(cellText("campaign_id", { platform: "meta", id: "1" })).toEqual({
      kind: "shown",
      text: JSON.stringify({ platform: "meta", id: "1" }),
    });
  });

  it("renders evidence as tables with sources and the timeline newest first", () => {
    const [sql, meta] = evidenceTables(detail.evidence);
    expect(sql?.columns.map((column) => column.label)).toEqual(["Campaign", "Spend", "Orders"]);
    expect(sql?.rows).toEqual([
      [
        { kind: "shown", text: "meta:1" },
        { kind: "shown", text: "₹38,000" },
        { kind: "shown", text: "41" },
      ],
    ]);
    expect(sql?.source).toBe("Warehouse query (2 rows)");
    expect(meta?.columns.map((column) => column.label)).toEqual(["Orders"]);
    expect(sql?.columns.map((column) => column.numeric)).toEqual([false, true, true]);
    expect(timeline(detail, TZ)).toEqual([
      {
        id: "e2",
        title: "Amounts edited",
        detail: "Monthly amount: ₹15,000 → ₹10,000",
        by: "Asha Rao",
        when: "4 Dec, 10:12 IST",
      },
      { id: "e1", title: "Raised by the Revenue truth check", by: "CiteLadder", when: "4 Dec, 06:00 IST" },
    ]);
    expect(timeline({ ...detail, skillTitle: "Keyword audit" }, TZ).at(-1)?.title).toBe(
      "Raised by the Keyword audit skill",
    );
    expect(timeline({ ...detail, fromAdDraft: true }, TZ).at(-1)?.title).toBe("Sent for approval from an ad draft");
    expect(findingLabel(detail)).toBe("AI finding");
    expect(findingLabel({ ...detail, fromAdDraft: true })).toBe("Sent for approval");
  });
});

describe("decision request schemas", () => {
  it("requires a listed reason, and a note for Other", () => {
    expect(declineSchema.safeParse({}).success).toBe(false);
    expect(declineSchema.safeParse({ reason: "Other" }).success).toBe(false);
    expect(declineSchema.safeParse({ reason: "Other", note: "Client paused it" }).success).toBe(true);
    expect(declineSchema.safeParse({ reason: "Too risky", note: "" }).data).toEqual({ reason: "Too risky" });
    expect(approveSchema.safeParse({ edits: { amount_paise_month: 1.5 } }).success).toBe(false);
    expect(approveSchema.safeParse({ extra: true }).success).toBe(false);
  });
});
