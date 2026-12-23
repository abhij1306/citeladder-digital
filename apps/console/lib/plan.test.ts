import { newPlanItemSchema } from "@citeladder/core";
import type { PlanItem } from "@citeladder/db";
import { describe, expect, it } from "vitest";
import { newPlanDraft, planRows } from "./plan";

const scope = { clientId: "demo", today: "2026-12-23" };
const base = { id: "i", title: "Move budget", why: null, metric: "spend", dueOn: "2026-12-20" } as const;

function row(source: PlanItem["source"]) {
  return planRows([{ ...base, source }], scope)[0];
}

describe("planRows", () => {
  it("shows an Action's own status and measured result and links to it", () => {
    const measured = { outcome: "improved", metric: "matched_revenue", change_pct: 18.2 };
    expect(row({ kind: "action", actionId: "a1", status: "verified", measured })).toMatchObject({
      href: "/c/demo/actions/a1",
      helps: "Spend",
      overdue: false,
      status: { word: "Verified" },
      result: "Verified: matched revenue up 18%",
    });
    expect(row({ kind: "action", actionId: "a1", status: "measuring", measured: null })).toMatchObject({
      overdue: true,
      result: null,
    });
  });

  it("marks open work past its date as overdue, and finished work as done with its result", () => {
    expect(row({ kind: "work", status: "in_progress", outcome: null, doneOn: null })).toMatchObject({
      href: null,
      overdue: true,
    });
    expect(row({ kind: "work", status: "done", outcome: "Sent", doneOn: "2026-11-30" })).toMatchObject({
      overdue: false,
      status: { word: "Done" },
      result: "Sent",
    });
  });
});

describe("the plan form", () => {
  it("suggests a date two weeks out, or the end of a later month", () => {
    expect(newPlanDraft("2026-12", "2026-12-23").dueOn).toBe("2027-01-06");
    expect(newPlanDraft("2027-03", "2026-12-23").dueOn).toBe("2027-03-31");
  });

  it("stores blank notes as none and refuses work without a name", () => {
    const typed = {
      kind: "work",
      title: " Shoot ",
      why: " ",
      metric: null,
      dueOn: "2027-01-06",
      outcome: "",
      doneOn: null,
    };
    const parsed = newPlanItemSchema.parse({ ...typed, status: "planned" });
    expect(parsed).toMatchObject({ title: "Shoot", why: null, outcome: null });
    expect(newPlanItemSchema.safeParse(parsed).success).toBe(true);
    expect(newPlanItemSchema.safeParse({ ...typed, status: "planned", title: " " }).success).toBe(false);
    expect(newPlanItemSchema.safeParse({ ...typed, status: "done" }).error?.issues[0]?.path).toEqual(["doneOn"]);
    expect(newPlanItemSchema.safeParse({ ...typed, status: "done", doneOn: "2027-01-05" }).success).toBe(true);
  });
});
