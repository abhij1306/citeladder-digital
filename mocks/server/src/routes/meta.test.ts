import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { AUTH, mockApp } from "../testing.ts";

const account = "/meta/v27.0/act_100000000001";
const headers = AUTH.bearer;
const range = encodeURIComponent(JSON.stringify({ since: "2026-11-02", until: "2026-11-03" }));

describe("meta marketing API mock", () => {
  it("lists campaigns, ad sets, ads and creatives with requested fields only", async () => {
    const { call } = mockApp();
    const campaigns = await call(`${account}/campaigns?fields=name,daily_budget,status`, { headers });
    const ads = await call(`${account}/ads?fields=adset_id,creative{id}&limit=1`, { headers });
    const creatives = await call(`${account}/adcreatives?fields=object_type`, { headers });
    expect(campaigns.body).toEqual({
      data: [
        { id: "120000000001", name: "Bed cover sets - Sales", daily_budget: "500000", status: "ACTIVE" },
        { id: "120000000002", name: "Retargeting - Cart", status: "ACTIVE" },
      ],
      paging: { cursors: { before: expect.any(String), after: expect.any(String) } },
    });
    expect(ads.body).toMatchObject({
      data: [{ id: "120000000201", adset_id: "120000000101", creative: { id: "120000000301" } }],
      paging: { next: expect.stringContaining("after=") },
    });
    expect(creatives.body).toMatchObject({
      data: [{ object_type: "SHARE" }, { object_type: "VIDEO" }, { object_type: "PHOTO" }],
    });
  });

  it("returns daily ad-level insights with spend in rupees and purchase actions", async () => {
    const { call } = mockApp();
    const { body } = await call(
      `${account}/insights?level=ad&time_increment=1&time_range=${range}&fields=ad_id,campaign_id,spend,impressions,clicks,ctr,actions,action_values&limit=100`,
      { headers },
    );
    const rows = (body as { data: Record<string, unknown>[] }).data;
    expect(rows).toHaveLength(4);
    expect(rows[0]).toEqual({
      ad_id: "120000000201",
      campaign_id: "120000000001",
      spend: "2100.00",
      impressions: "18000",
      clicks: "270",
      ctr: "1.5",
      actions: [{ action_type: "purchase", value: "2" }],
      action_values: [{ action_type: "purchase", value: "25998.00" }],
      date_start: "2026-11-02",
      date_stop: "2026-11-02",
    });
    expect(rows[2]).toMatchObject({ ad_id: "120000000203", spend: "600.00" });
    expect(rows[2]).not.toHaveProperty("actions");
  });

  it("aggregates campaign insights over the whole range", async () => {
    const { call } = mockApp();
    const { body } = await call(`${account}/insights?level=campaign&time_range=${range}&fields=campaign_id,spend`, {
      headers,
    });
    expect(body).toMatchObject({
      data: [
        { campaign_id: "120000000001", spend: "5100.00", date_start: "2026-11-02", date_stop: "2026-11-03" },
        { campaign_id: "120000000002", spend: "600.00" },
      ],
    });
  });

  it("pages with a valid limit and a next link", async () => {
    const { call } = mockApp();
    const first = await call(`${account}/campaigns?limit=1&fields=name`, { headers });
    const negative = await call(`${account}/campaigns?limit=-1&fields=name`, { headers });
    const page = first.body as { data: unknown[]; paging: { next?: string } };
    expect(page.data).toHaveLength(1);
    expect(page.paging.next).toContain("after=");
    expect((negative.body as { data: unknown[] }).data).toHaveLength(2);
  });

  it("updates a campaign budget and pauses an ad, recording both writes", async () => {
    const { call, send } = mockApp();
    const budget = await call("/meta/v27.0/120000000001", {
      method: "POST",
      headers: { ...headers, "content-type": "application/x-www-form-urlencoded" },
      body: "daily_budget=650000",
    });
    const pause = await send("/meta/v27.0/120000000202", { headers, json: { status: "PAUSED" } });
    expect(budget.body).toEqual({ success: true });
    expect(pause.body).toEqual({ success: true });
    expect((await call("/meta/v27.0/120000000001?fields=daily_budget", { headers })).body).toEqual({
      id: "120000000001",
      daily_budget: "650000",
    });
    expect((await call("/meta/v27.0/120000000202?fields=status", { headers })).body).toEqual({
      id: "120000000202",
      status: "PAUSED",
    });
    expect((await call("/_admin/log?prefix=/meta")).body).toMatchObject({
      writes: [
        { path: "/meta/v27.0/120000000001", body: { daily_budget: 650000 } },
        { path: "/meta/v27.0/120000000202", body: { status: "PAUSED" } },
      ],
    });
  });

  it("creates a custom audience and accepts hashed users, counting invalid entries", async () => {
    const { call, send } = mockApp();
    const created = await send(`${account}/customaudiences`, {
      headers,
      json: { name: "Cart abandoners", subtype: "CUSTOM", customer_file_source: "USER_PROVIDED_ONLY" },
    });
    const id = (created.body as { id: string }).id;
    const hash = createHash("sha256").update("customer10001@example.invalid").digest("hex");
    const users = await send(`/meta/v27.0/${id}/users`, {
      headers,
      json: { payload: { schema: "EMAIL_SHA256", data: [hash, "not-a-hash"] } },
    });
    expect(users.body).toMatchObject({ audience_id: id, num_received: 2, num_invalid_entries: 1 });
    expect((await call(`/meta/v27.0/${id}?fields=approximate_count_lower_bound`, { headers })).body).toEqual({
      id,
      approximate_count_lower_bound: 1,
    });
  });

  it("refuses other ad accounts, unknown objects, empty updates and ad budgets with Graph errors", async () => {
    const { call, send } = mockApp();
    const other = await call("/meta/v27.0/act_999/campaigns", { headers });
    const missing = await send("/meta/v27.0/999", { headers, json: { status: "PAUSED" } });
    const empty = await send("/meta/v27.0/120000000001", { headers, json: {} });
    const adBudget = await send("/meta/v27.0/120000000202", { headers, json: { daily_budget: 90000 } });
    expect([empty.status, adBudget.status]).toEqual([400, 400]);
    expect(other.status).toBe(400);
    expect(other.body).toMatchObject({ error: { type: "OAuthException", code: 100 } });
    expect(missing.status).toBe(400);
    expect((await call("/_admin/log")).body).toEqual({ writes: [] });
  });
});
