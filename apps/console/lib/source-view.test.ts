import { credentialProblems } from "@citeladder/core";
import type { ConnectionRow, DirectSourceRow } from "@citeladder/db";
import { describe, expect, it } from "vitest";
import { secretStore } from "./secret-entry";
import { SOURCE_FORMS } from "./source-forms";
import { setupFor, sourceView, throughLabel, type SourceFacts } from "./source-view";

const AT = new Date("2026-12-04T05:30:00Z");
const connected: DirectSourceRow = {
  clientId: "acme",
  source: "shopify",
  connectionId: "1",
  account: "acme.myshopify.com",
  auth: "app",
  settings: { clientId: "id", managerId: null, pageId: null },
  credentialsSetAt: AT,
  test: { steps: [{ name: "Sign-in", state: "ok", detail: "Acme" }] },
  testedAt: AT,
  pullState: "done",
  pullNote: null,
  pulledAt: AT,
  progressAt: AT,
};
const recorded: ConnectionRow = {
  id: "2",
  kind: "meta_ads",
  externalRef: "act_1",
  method: "airbyte+mcp",
  state: "healthy",
  lastSyncAt: AT,
  lastError: null,
};
const facts = (direct: readonly DirectSourceRow[], connections: readonly ConnectionRow[] = []): SourceFacts => ({
  connections,
  direct,
  records: new Map([["shopify", 123_456]]),
  timeZone: "Asia/Kolkata",
});
const shopify = (change: Partial<DirectSourceRow>) => sourceView("shopify", facts([{ ...connected, ...change }]));

describe("account status as people read it", () => {
  it("uses the working account when another one of the same platform is off", () => {
    const off: ConnectionRow = { ...recorded, id: "1", externalRef: "act_0", method: "direct", state: "off" };
    const view = sourceView("facebook_marketing", facts([], [off, recorded]));
    expect(view.status).toMatchObject({ word: "Connected", settled: true });
  });

  it("says what each state means and shows the reason of a failure", () => {
    expect(sourceView("shopify", facts([])).status.word).toBe("Not connected");
    expect(shopify({ test: null, testedAt: null }).status.word).toBe("Testing");
    const failed = { steps: [{ name: "Currency", state: "failed" as const, detail: "The account reports in USD" }] };
    expect(shopify({ test: failed }).status).toMatchObject({
      word: "Test failed",
      detail: "Currency: The account reports in USD",
    });
    expect(shopify({ pullState: "running", pulledAt: null }).status).toMatchObject({
      word: "Loading",
      detail: "1,23,456 records so far",
      settled: false,
    });
    expect(shopify({ pullState: "waiting", test: null }).status.settled).toBe(true);
    expect(shopify({ pullState: "waiting", pulledAt: null }).status.settled).toBe(false);
    expect(shopify({ pullState: "failed", pullNote: "Shopify is limiting requests" }).status.detail).toBe(
      "Shopify is limiting requests",
    );
    expect(shopify({}).status).toMatchObject({ word: "Connected", settled: true });
    expect(shopify({}).stored).toMatchObject({ signIn: "App credentials", account: "acme.myshopify.com" });
  });

  it("is ready with a store and one ad account, or with one ad account for lead generation", () => {
    expect(setupFor("ecommerce", facts([connected])).ready).toBe(false);
    expect(setupFor("ecommerce", facts([connected], [recorded])).ready).toBe(true);
    expect(setupFor("ecommerce", facts([connected], [{ ...recorded, state: "off" }])).ready).toBe(false);
    const removed = { ...recorded, method: "direct", state: "off" as const };
    expect(sourceView("facebook_marketing", facts([], [removed])).status.word).toBe("Disconnected");
    expect(setupFor("lead_gen", facts([], [recorded])).ready).toBe(true);
    expect(setupFor("lead_gen", facts([])).steps.map((step) => step.source)).not.toContain("shopify");
  });

  it("names how a connection loads", () => {
    expect(throughLabel(recorded, "Airbyte + Meta Ads MCP")).toBe("Airbyte + Meta Ads MCP");
    expect(throughLabel({ ...recorded, method: "direct" }, "Airbyte + Meta Ads MCP")).toBe("Direct + Meta Ads MCP");
  });
});

describe("credential entry", () => {
  it("points at every empty required field of each sign-in", () => {
    for (const [source, form] of Object.entries(SOURCE_FORMS)) {
      for (const signIn of form.signIns) {
        const names = signIn.fields.map((field) => field.name);
        const body = { source, auth: signIn.auth, account: "", ...Object.fromEntries(names.map((name) => [name, ""])) };
        const required = names.filter((name) => name !== "managerId" && name !== "pageId");
        expect([...credentialProblems(body)].sort()).toEqual(["account", ...required].sort());
      }
    }
    expect(credentialProblems({ source: "shopify", auth: "token", account: "acme", token: "shpat_1" })).toEqual([]);
  });

  it("refuses to save without an encryption key", async () => {
    const store = secretStore({ NODE_ENV: "test" });
    expect(store.kind === "denied" ? store.response.status : null).toBe(503);
  });
});
