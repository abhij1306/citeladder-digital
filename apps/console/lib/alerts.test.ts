import { alertSettings } from "@citeladder/core";
import type { AlertBoard } from "@citeladder/db";
import { describe, expect, it } from "vitest";
import { alertsView } from "./alerts";

const AT = new Date("2026-12-01T05:20:00Z");
const BOARD: AlertBoard = {
  recent: [
    {
      id: "a1",
      rule: "connection_down",
      title: "Meta Ads needs attention",
      detail: "Token expired",
      path: "/settings",
      createdAt: AT,
    },
  ],
  recipients: [
    { id: "r1", channel: "email", address: "a@example.com", alerts: true, dailySummary: true, last: null },
    {
      id: "r2",
      channel: "whatsapp",
      address: "919800000001",
      alerts: true,
      dailySummary: false,
      last: { kind: "alert", state: "failed", error: "WhatsApp alerts are not set up on this server.", updatedAt: AT },
    },
  ],
  settings: alertSettings([{ rule: "spend_spike", enabled: false, threshold: 80 }]),
};
const SHOP = { id: "acme", timeZone: "Asia/Kolkata", sellsOnline: true };

describe("alertsView", () => {
  it("links each alert to the client's own screen, in the client's time", () => {
    const [alert] = alertsView(BOARD, SHOP).recent;
    expect(alert).toMatchObject({ href: "/c/acme/settings", rule: "Connection needs attention" });
    expect(alert?.raised).toContain("10:50");
  });

  it("says why a message did not go out", () => {
    const { recipients } = alertsView(BOARD, SHOP);
    expect(recipients.map((row) => row.address)).toEqual(["a@example.com", "+919800000001"]);
    expect(recipients[0]?.last).toBeNull();
    expect(recipients[1]?.last).toMatchObject({
      word: "Not sent",
      tone: "negative",
      note: "WhatsApp alerts are not set up on this server.",
    });
  });

  it("offers a lead generation client only the rules that apply to it", () => {
    expect(alertsView(BOARD, SHOP).rules).toHaveLength(7);
    const rules = alertsView(BOARD, { ...SHOP, sellsOnline: false }).rules;
    expect(rules.map((row) => row.rule)).toEqual([
      "connection_down",
      "spend_spike",
      "goal_off_track",
      "high_priority_action",
    ]);
    expect(rules[1]).toMatchObject({ enabled: false, limit: { value: 80 } });
  });
});
