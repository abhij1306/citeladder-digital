import { describe, expect, it } from "vitest";
import {
  adRights,
  bookingTermsSchema,
  creatorContactSchema,
  deliverableChangeSchema,
  isLate,
  newCreatorCampaignSchema,
  newCreatorSchema,
  usageRightsSchema,
} from "./creators.ts";

const TODAY = "2026-12-23";
const paid = { kind: "paid_ads", starts_on: "2026-11-01", proof: "Contract, clause 4" } as const;

describe("usage rights", () => {
  it("allows ads only inside a paid-ads period and warns in its last 30 days", () => {
    expect(adRights({ kind: "none" }, TODAY)).toEqual({ kind: "not_granted" });
    expect(adRights({ ...paid, kind: "organic", ends_on: null }, TODAY)).toEqual({ kind: "not_granted" });
    expect(adRights({ ...paid, starts_on: "2026-12-24", ends_on: null }, TODAY)).toEqual({
      kind: "not_started",
      startsOn: "2026-12-24",
    });
    expect(adRights({ ...paid, ends_on: "2026-12-22" }, TODAY)).toEqual({ kind: "expired", endedOn: "2026-12-22" });
    expect(adRights({ ...paid, ends_on: TODAY }, TODAY)).toMatchObject({ kind: "allowed", expiring: true });
    expect(adRights({ ...paid, ends_on: "2027-01-23" }, TODAY)).toMatchObject({ kind: "allowed", expiring: false });
    expect(adRights({ ...paid, ends_on: null }, TODAY)).toEqual({ kind: "allowed", endsOn: null, expiring: false });
  });

  it("needs proof and an end that is not before the start", () => {
    expect(usageRightsSchema.safeParse({ ...paid, proof: " ", ends_on: null }).success).toBe(false);
    expect(usageRightsSchema.safeParse({ ...paid, ends_on: "2026-10-31" }).success).toBe(false);
  });
});

describe("creator input", () => {
  it("drops the @ from a handle and stores codes the way the matcher compares them", () => {
    const creator = { name: "Meera", platform: "instagram", handle: "@meera.at.home", followers: null, niche: null };
    expect(newCreatorSchema.parse(creator).handle).toBe("meera.at.home");
    const terms = { fee_paise: 0, product_cost_paise: 0, coupon_code: " meera10 ", payment: "agreed" };
    expect(bookingTermsSchema.parse(terms).coupon_code).toBe("MEERA10");
  });

  it("refuses an empty contact and an approval without the ad label check", () => {
    expect(creatorContactSchema.safeParse({ email: null, phone: null }).success).toBe(false);
    expect(creatorContactSchema.safeParse({ email: null, phone: "+91 90000 10001" }).success).toBe(true);
    const approve = { kind: "approve", seen: { asset_ref: "creator-content/demo/one.png", post_url: null } };
    expect(deliverableChangeSchema.safeParse({ ...approve, disclosure_checked: true }).success).toBe(true);
    expect(deliverableChangeSchema.safeParse({ ...approve, disclosure_checked: false }).success).toBe(false);
  });

  it("measures a product id in bytes, as the database does", () => {
    const campaign = { name: "Diwali", kind: "ugc", brief: "Show it.", starts_on: TODAY, ends_on: TODAY };
    expect(newCreatorCampaignSchema.safeParse({ ...campaign, product_id: "p".repeat(128) }).success).toBe(true);
    expect(newCreatorCampaignSchema.safeParse({ ...campaign, product_id: "é".repeat(128) }).success).toBe(false);
  });

  it("calls a deliverable late only while the creator still owes it", () => {
    expect(isLate({ status: "due", dueOn: "2026-12-22" }, TODAY)).toBe(true);
    expect(isLate({ status: "due", dueOn: TODAY }, TODAY)).toBe(false);
    expect(isLate({ status: "submitted", dueOn: "2026-12-01" }, TODAY)).toBe(false);
  });
});
