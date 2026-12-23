import { LIMITS, type PageAuditResult } from "@citeladder/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient } from "./clients.ts";
import {
  addClientSite,
  auditableSites,
  failPageAudit,
  finishPageAudit,
  listClientSites,
  listPageAudits,
  pageAuditById,
  removeClientSite,
  startPageAudit,
} from "./page-audits.ts";
import { competitors } from "./schema.ts";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "./test-database.ts";

const adminUrl = testDatabaseUrl();
const NOW = new Date("2026-12-05T06:00:00Z");
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
const RESULT: PageAuditResult = {
  report: {
    finalUrl: "https://shop.example/p",
    businessModel: "ecommerce",
    title: "Quilt",
    responseMs: 200,
    htmlBytes: 900,
    notChecked: [],
  },
  findings: [
    { key: "no_price", area: "message", severity: "high", problem: "p", evidence: "e", fix: "f" },
    { key: "no_reviews", area: "trust", severity: "medium", problem: "p", evidence: "e", fix: "f" },
  ],
};

describe.skipIf(adminUrl === undefined)("page audits", () => {
  let database: TestDatabase;
  let clientId: string;
  let other: string;
  let userId: string;
  const start = ({ url, client = clientId, now = NOW }: { url: string; client?: string; now?: Date }) =>
    startPageAudit(database.db, { clientId: client, url, userId, now });
  const started = async (now = NOW) => {
    const result = await start({ url: "https://www.shop.example/p", now });
    if (result.kind !== "started") throw new Error(result.kind);
    return { clientId, auditId: result.auditId };
  };

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    clientId = `${database.prefix}_a`;
    other = `${database.prefix}_b`;
    for (const slug of [clientId, other]) {
      await createClient(database.db, { client: { slug, name: slug }, actor: "test" });
    }
    const [user] = await database.db.$client<{ id: string }[]>`
      insert into core.users (email, name, role) values ('audits@example.test', 'Tester', 'marketer') returning id`;
    userId = user?.id ?? "";
    await database.db
      .insert(competitors)
      .values({ clientId, name: "Rival", website: "https://www.rival.example/shop", source: "manual" });
    await addClientSite(database.db, { clientId, host: "shop.example" });
  });

  afterAll(() => database.close());

  it("audits only the client's own sites", async () => {
    expect(await start({ url: "https://rival.example/" })).toEqual({ kind: "competitor" });
    expect(await start({ url: "https://shop.example.evil.example/" })).toMatchObject({ kind: "unknown_site" });
    expect(await start({ url: "https://blog.shop.example/" })).toMatchObject({ kind: "unknown_site" });
    expect(await start({ url: "https://shop.example/", client: other })).toMatchObject({ kind: "unknown_site" });
  });

  it("refuses a competitor's site and keeps the list short", async () => {
    const add = (host: string) => addClientSite(database.db, { clientId: other, host });
    expect(await addClientSite(database.db, { clientId, host: "rival.example" })).toBe("competitor");
    expect(await addClientSite(database.db, { clientId, host: "m.rival.example" })).toBe("competitor");
    const hosts = Array.from({ length: LIMITS.clientSites }, (_, index) => `s${index}.example`);
    expect(new Set(await Promise.all(hosts.map(add)))).toEqual(new Set(["added"]));
    expect(await add("one-more.example")).toBe("full");
    expect(await add("s0.example")).toBe("added");
    expect(await removeClientSite(database.db, { clientId, host: "s0.example" })).toBe(false);
    expect(await removeClientSite(database.db, { clientId: other, host: "s0.example" })).toBe(true);
    expect(await listClientSites(database.db, other)).toHaveLength(LIMITS.clientSites - 1);
  });

  it("stops checking a saved site once it is a competitor's", async () => {
    const host = "turned.example";
    expect(await addClientSite(database.db, { clientId, host })).toBe("added");
    expect(await auditableSites(database.db, clientId)).toContain(host);
    await database.db
      .insert(competitors)
      .values({ clientId, name: "Turned", website: `https://${host}`, source: "manual" });
    expect(await start({ url: `https://${host}/` })).toEqual({ kind: "competitor" });
    expect(await auditableSites(database.db, clientId)).toEqual(["shop.example"]);
  });

  it("stores the result once, for its own client", async () => {
    const ref = await started();
    expect(await finishPageAudit(database.db, { ...ref, clientId: other, result: RESULT, now: later(1) })).toBe(false);
    expect(await finishPageAudit(database.db, { ...ref, result: RESULT, now: later(1) })).toBe(true);
    expect(await finishPageAudit(database.db, { ...ref, result: RESULT, now: later(2) })).toBe(false);
    await failPageAudit(database.db, { ...ref, error: "late", now: later(2) });
    const stored = await pageAuditById(database.db, { ...ref, now: later(60) });
    expect(stored?.audit).toMatchObject({ status: "done", error: null, report: RESULT.report });
    expect(stored?.findings.map((finding) => finding.key)).toEqual(["no_price", "no_reviews"]);
    expect(await pageAuditById(database.db, { ...ref, clientId: other, now: NOW })).toBeUndefined();
    const [row] = await listPageAudits(database.db, { clientId, now: NOW });
    expect(row?.counts).toEqual({ high: 1, medium: 1, low: 0 });
  });

  it("shows a check that never finished as failed", async () => {
    const ref = await started(later(1));
    const at = async (minutes: number) =>
      (await pageAuditById(database.db, { ...ref, now: later(1 + minutes) }))?.audit.status;
    expect(await at(LIMITS.pageAuditStaleMinutes)).toBe("running");
    expect(await at(LIMITS.pageAuditStaleMinutes + 1)).toBe("failed");
    await failPageAudit(database.db, { ...ref, error: "The page could not be reached.", now: later(2) });
    expect((await pageAuditById(database.db, { ...ref, now: later(3) }))?.audit.error).toBe(
      "The page could not be reached.",
    );
  });

  it("limits how many pages one client checks in an hour, also at the same moment", async () => {
    const tomorrow = later(1_440);
    const results = await Promise.all(
      Array.from({ length: LIMITS.pageAuditsPerHour + 2 }, () =>
        start({ url: "https://shop.example/", now: tomorrow }),
      ),
    );
    expect(results.filter((result) => result.kind === "started")).toHaveLength(LIMITS.pageAuditsPerHour);
    expect((await start({ url: "https://shop.example/", now: later(1_501) })).kind).toBe("started");
  });
});
