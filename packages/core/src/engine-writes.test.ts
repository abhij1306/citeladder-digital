import { describe, expect, it } from "vitest";
import {
  campaignBodySchemas,
  campaignRefParamSchema,
  engineWriteAudit,
  engineWriteJobId,
  flowChangeSchema,
  localTimeToInstant,
  newSegmentSchema,
  parseEngineWrite,
} from "./engine-writes.ts";

const KEY = "4f8e2b7a-1c3d-4e5f-8a9b-0c1d2e3f4a5b";

describe("engine write requests", () => {
  it("parses campaign refs, local times in the client's zone and request bodies", () => {
    expect(campaignRefParamSchema.parse("email:12")).toEqual({ platform: "email", campaignId: "12" });
    expect(campaignRefParamSchema.parse("email%3A12")).toEqual({ platform: "email", campaignId: "12" });
    expect(campaignRefParamSchema.parse("social:50%")).toEqual({ platform: "social", campaignId: "50%" });
    expect(campaignRefParamSchema.safeParse("fax:12").success).toBe(false);
    expect(campaignRefParamSchema.safeParse("email:").success).toBe(false);
    expect(campaignRefParamSchema.safeParse("12").success).toBe(false);
    expect(localTimeToInstant("2026-12-08T10:00", "Asia/Kolkata")?.toISOString()).toBe("2026-12-08T04:30:00.000Z");
    expect(localTimeToInstant("2026-02-30T10:00", "Asia/Kolkata")).toBeNull();
    expect(campaignBodySchemas.schedule.parse({ at: "2026-12-08T10:00", key: KEY })).toEqual({
      verb: "schedule",
      at: "2026-12-08T10:00",
      key: KEY,
    });
    expect(campaignBodySchemas.schedule.safeParse({ at: "2026-12-08 10:00", key: KEY }).success).toBe(false);
    const six = ["a@b.test", "c@d.test", "e@f.test", "g@h.test", "i@j.test", "k@l.test"];
    expect(campaignBodySchemas.test.safeParse({ to: six, key: KEY }).success).toBe(false);
    expect(campaignBodySchemas.pause.safeParse({ key: "not-a-uuid" }).success).toBe(false);
  });

  it("accepts flow changes only for params the marketer saw, and segment rules with a usable name", () => {
    expect(flowChangeSchema.safeParse({ kind: "active", active: false, key: KEY }).success).toBe(true);
    expect(
      flowChangeSchema.safeParse({ kind: "params", expected: {}, params: { offer_code: "X" }, key: KEY }).success,
    ).toBe(false);
    expect(newSegmentSchema.parse({ name: " Buyers ", who: "email", key: KEY })).toEqual({
      name: "Buyers",
      who: "email",
      key: KEY,
    });
    expect(newSegmentSchema.safeParse({ name: "--", who: "email", key: KEY }).success).toBe(false);
    expect(newSegmentSchema.safeParse({ name: "Pune", who: "city", key: KEY }).success).toBe(false);
  });

  it("names one job per idempotency key and one audit line per write", () => {
    const flow = parseEngineWrite({
      name: "flow_write",
      data: {
        clientId: "demo",
        actor: "m@cube27.test",
        requestedAt: "2026-12-04T06:30:00.000Z",
        flowRef: "f1",
        change: { kind: "active", active: false, key: KEY },
      },
    });
    expect(engineWriteJobId(flow)).toBe(`flow_write--demo--${KEY}`);
    expect(engineWriteAudit(flow)).toEqual({
      verb: "flow.active",
      target: "flow:demo:f1",
      detail: { change: { active: false } },
    });
    const campaign = parseEngineWrite({
      name: "campaign_write",
      data: {
        clientId: "demo",
        actor: "m@cube27.test",
        requestedAt: "2026-12-04T06:30:00.000Z",
        ref: { platform: "email", campaignId: "12" },
        change: { verb: "test", to: ["team@cube27.test"], key: KEY },
      },
    });
    expect(engineWriteAudit(campaign)).toEqual({ verb: "campaign.test", target: "campaign:demo:email:12", detail: {} });
    const segment = parseEngineWrite({
      name: "segment_write",
      data: {
        clientId: "demo",
        actor: "m@cube27.test",
        requestedAt: "2026-12-04T06:30:00.000Z",
        segment: { name: "Pune", who: "city", city: "Pune", key: KEY },
      },
    });
    expect(engineWriteJobId(segment)).toBe(`segment_write--demo--${KEY}`);
    expect(engineWriteAudit(segment)).toEqual({
      verb: "segment.create",
      target: "segment:demo:Pune",
      detail: { who: "city" },
    });
    expect(() =>
      parseEngineWrite({ name: "segment_write", data: { clientId: "demo", actor: "m", segment: {}, extra: 1 } }),
    ).toThrow();
    expect(() => parseEngineWrite({ name: "other", data: {} })).toThrow("unknown engine write job other");
  });
});
