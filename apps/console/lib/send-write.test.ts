import { describe, expect, it } from "vitest";
import { awaitsWorker, freshKey, keyForChange, outcomeNotice } from "./send-write";

describe("engine write answers in the Console", () => {
  it("keeps the idempotency key only for a retry of the same change", () => {
    const first = keyForChange(freshKey(), { kind: "active", active: false });
    expect(keyForChange(first, { kind: "active", active: false }).key).toBe(first.key);
    expect(keyForChange(first, { kind: "params", params: { offer_code: "CART7" } }).key).not.toBe(first.key);
  });

  it("waits on the worker only while the change may still apply", () => {
    expect(awaitsWorker({ kind: "outcome", outcome: { kind: "queued" } })).toBe(true);
    expect(awaitsWorker({ kind: "outcome", outcome: { kind: "unavailable" } })).toBe(true);
    expect(awaitsWorker({ kind: "failed" })).toBe(true);
    expect(awaitsWorker({ kind: "outcome", outcome: { kind: "failed" } })).toBe(false);
    expect(awaitsWorker({ kind: "outcome", outcome: { kind: "applied", ref: "1" } })).toBe(false);
    expect(awaitsWorker({ kind: "rejected", code: "unauthenticated", fields: [] })).toBe(true);
    expect(awaitsWorker({ kind: "rejected", code: "invalid", fields: ["name"] })).toBe(false);
  });

  it("tells the marketer what the worker answered", () => {
    expect(outcomeNotice({ kind: "applied", ref: "1" }, "n8n")).toBeNull();
    expect(outcomeNotice({ kind: "queued" }, "n8n")).toEqual({
      tone: "done",
      text: "The worker is still applying this in n8n. Reload in a minute to see it.",
    });
    expect(outcomeNotice({ kind: "expired" }, "Twenty")).toEqual({
      tone: "problem",
      text: "The change waited too long for the worker, so nothing changed in Twenty. Send it again if it is still wanted.",
    });
    expect(outcomeNotice({ kind: "not_connected" }, "Twenty")?.text).toBe(
      "Twenty is not connected for this client, so nothing changed.",
    );
  });
});
