import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createLogger, type PageAuditPayload } from "@citeladder/core";
import { addClientSite, createClient, pageAuditById, schema, startPageAudit } from "@citeladder/db";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "@citeladder/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runPageAudit } from "./worker.ts";

const adminUrl = testDatabaseUrl();
const NOW = new Date("2026-12-05T06:00:00Z");

describe.skipIf(adminUrl === undefined)("runPageAudit", () => {
  let database: TestDatabase;
  let clientId: string;
  let userId: string;
  const visits: string[] = [];
  const server = createServer((request, response) => {
    visits.push(request.url ?? "");
    if (request.url === "/away") response.writeHead(302, { location: "https://other.example/" }).end();
    else
      response
        .writeHead(200, { "content-type": "text/html" })
        .end("<h1>Modular kitchens in Pune</h1><p>Read our reviews</p>");
  });

  const run = async (path: string, inside = false) => {
    const started = await startPageAudit(database.db, {
      clientId,
      url: `http://shop.example${path}`,
      userId,
      now: NOW,
    });
    if (started.kind !== "started") throw new Error(started.kind);
    const ref: PageAuditPayload = { clientId, auditId: started.auditId };
    const deps = {
      db: database.db,
      logger: createLogger("page-audit-test", () => undefined),
      now: () => NOW,
      network: {
        resolve: () => Promise.resolve([{ address: "127.0.0.1", family: 4 }]),
        port: (server.address() as AddressInfo).port,
        ...(inside ? {} : { isAllowedAddress: () => true }),
      },
    };
    await runPageAudit(deps, ref);
    await runPageAudit(deps, ref);
    return pageAuditById(database.db, { ...ref, now: NOW });
  };

  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    database = await createTestDatabase(adminUrl ?? "");
    clientId = `${database.prefix}_audit`;
    await createClient(database.db, {
      client: { slug: clientId, name: clientId, businessModel: "lead_gen" },
      actor: "test",
    });
    const [user] = await database.db
      .insert(schema.users)
      .values({ email: "audit-worker@example.test", name: "Tester", role: "marketer" })
      .returning({ id: schema.users.id });
    userId = user?.id ?? "";
    await addClientSite(database.db, { clientId, host: "shop.example" });
  });

  afterAll(async () => {
    server.closeAllConnections();
    server.close();
    await database.close();
  });

  it("reads the page once and stores findings for the client's business model", async () => {
    const stored = await run("/kitchens");
    expect(visits).toEqual(["/kitchens"]);
    expect(stored?.audit).toMatchObject({ status: "done", report: { businessModel: "lead_gen" } });
    expect(stored?.findings.map((finding) => finding.key)).toEqual(
      expect.arrayContaining(["no_action", "not_secure", "no_mobile_layout"]),
    );
  });

  it("explains a page it refused to read", async () => {
    expect((await run("/away"))?.audit).toMatchObject({
      status: "failed",
      error: "The page forwards to a site that is not on this client's list.",
    });
  });

  it("does not connect to an internal address behind a public name", async () => {
    visits.length = 0;
    expect((await run("/", true))?.audit.error).toBe("This address does not lead to a public web page.");
    expect(visits).toEqual([]);
  });
});
