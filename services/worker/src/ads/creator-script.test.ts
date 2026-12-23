import { AdWriterError, fakeScript, type AdWriter } from "@citeladder/agent-runtime";
import { createLogger, type ScriptFacts } from "@citeladder/core";
import {
  createCreatorCampaign,
  creatorScript,
  schema,
  startCreatorScript,
  type Actor,
  type ScriptScope,
} from "@citeladder/db";
import { testDatabaseUrl } from "@citeladder/db/testing";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDemoClient, seedOnce, TEST_NOW, type DemoClient } from "../test-support.ts";
import { runCreatorScript } from "./creator-script.ts";

const adminUrl = testDatabaseUrl();
const actor: Actor = { id: "7c1e2d3f-9b1f-4c55-8f3e-2a8d4f1c7e91", email: "marketer@example.com" };

describe.skipIf(adminUrl === undefined)("creator script job", () => {
  let demo: DemoClient;
  let scope: ScriptScope;
  const seen: ScriptFacts[] = [];
  const start = async () => {
    const started = await startCreatorScript(demo.database.db, { ...scope, actor });
    if (started.kind !== "started") throw new Error(`the script request was ${started.kind}`);
    return started.requestId;
  };
  const run = (requestId: string, writeScript: AdWriter["writeScript"]) =>
    runCreatorScript(
      { db: demo.database.db, writer: { writeScript }, logger: createLogger("test"), now: () => TEST_NOW },
      { ...scope, requestId },
    );
  const fake: AdWriter["writeScript"] = (input) => {
    seen.push(input);
    return Promise.resolve(fakeScript(input));
  };

  beforeAll(async () => {
    demo = await createDemoClient(adminUrl ?? "");
    await demo.database.db
      .insert(schema.users)
      .values({ id: actor.id, email: actor.email, name: "Marketer", role: "marketer" });
    await seedOnce(demo, ["ingest_shopify", "ingest_ads"]);
    const campaign = await createCreatorCampaign(demo.database.db, {
      clientId: demo.clientId,
      actor,
      campaign: {
        name: "Winter quilts",
        kind: "ugc",
        brief: "Show the quilt in daily use.",
        product_id: null,
        starts_on: "2026-12-01",
        ends_on: "2026-12-31",
      },
    });
    if (campaign.kind !== "saved") throw new Error("the campaign was not saved");
    scope = { clientId: demo.clientId, campaignId: campaign.id };
  }, 180_000);

  afterAll(async () => {
    await demo.database.close();
  });

  it("writes from the brief and the most clicked ads, and keeps the last script when a rewrite fails", async () => {
    const { db } = demo.database;
    const first = await start();
    expect(await startCreatorScript(db, { ...scope, actor })).toEqual({ kind: "busy" });
    expect(await run(first, fake)).toEqual({ kind: "written" });
    expect(seen[0]?.ads[0]).toEqual({ name: "Gifting reel v2", format: "Video", click_rate_percent: 1.85 });
    expect(seen[0]?.ads).toHaveLength(3);
    const written = await creatorScript(db, scope);
    expect(written).toMatchObject({ state: "ready", error: null, basis: { brief: "Show the quilt in daily use." } });

    expect(await run(await start(), () => Promise.reject(new AdWriterError("no answer")))).toMatchObject({
      kind: "failed",
    });
    expect(await creatorScript(db, scope)).toMatchObject({ state: "failed", script: written?.script });
  });

  it("records the failure when the client is archived before the job runs", async () => {
    const { db } = demo.database;
    const requestId = await start();
    const setActive = (active: boolean) =>
      db.update(schema.clients).set({ active }).where(eq(schema.clients.id, scope.clientId));
    await setActive(false);
    expect(await run(requestId, fake)).toMatchObject({ kind: "failed" });
    await setActive(true);
    expect(await creatorScript(db, scope)).toMatchObject({
      state: "failed",
      error: "The client is no longer active.",
    });
  });

  it("ignores an older job once a newer request took over", async () => {
    const { db } = demo.database;
    const older = await start();
    await db.execute(sql`update core.creator_scripts set updated_at = now() - interval '1 day'`);
    const newer = await start();
    await run(older, () => Promise.reject(new AdWriterError("no answer")));
    expect(await creatorScript(db, scope)).toMatchObject({ state: "writing" });
    expect(await run(newer, fake)).toEqual({ kind: "written" });
    expect(await creatorScript(db, scope)).toMatchObject({ state: "ready" });
  });

  it("records the failure when the facts cannot be read", async () => {
    const { db } = demo.database;
    const requestId = await start();
    const rename = (from: string, to: string) =>
      db.execute(sql.raw(`alter table "c_${scope.clientId}".${from} rename to ${to}`));
    await rename("creative_daily", "creative_daily_away");
    expect(await run(requestId, fake)).toMatchObject({ kind: "failed" });
    await rename("creative_daily_away", "creative_daily");
    expect(await creatorScript(db, scope)).toMatchObject({ state: "failed" });
  });

  it("does not start for another client's campaign", async () => {
    const other = { clientId: "someone_else", campaignId: scope.campaignId, actor };
    expect(await startCreatorScript(demo.database.db, other)).toEqual({ kind: "not_found" });
  });
});
