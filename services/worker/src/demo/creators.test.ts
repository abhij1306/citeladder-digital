import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { localAssetStore } from "@citeladder/adapters/asset-store";
import { periodRange } from "@citeladder/core";
import { creatorBoard, revenueTruthData, schema, type CreatorBoard } from "@citeladder/db";
import { testDatabaseUrl } from "@citeladder/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDemoClient, seedOnce, TEST_NOW, type DemoClient } from "../test-support.ts";
import { seedDemoCreators } from "./creators.ts";

const adminUrl = testDatabaseUrl();
const TZ = "Asia/Kolkata";

describe.skipIf(adminUrl === undefined)("sample creators on the demo client", () => {
  let demo: DemoClient;
  let root: string;
  const truth = () =>
    revenueTruthData(demo.database.db, {
      clientId: demo.clientId,
      timeZone: TZ,
      period: periodRange({ kind: "month", month: "2026-11" }, TZ),
    });
  const seed = () =>
    seedDemoCreators(
      { db: demo.database.db, assets: localAssetStore(root) },
      { clientId: demo.clientId, now: TEST_NOW },
    );
  const read = () => creatorBoard(demo.database.db, { clientId: demo.clientId, timeZone: TZ, today: "2026-12-04" });
  const salesByCode = (board: CreatorBoard) =>
    board.bookings.flatMap((booking) =>
      booking.couponCode === null || board.sales.kind !== "measured"
        ? []
        : [[booking.couponCode, board.sales.byBooking.get(booking.id)?.orders ?? 0] as const],
    );

  beforeAll(async () => {
    demo = await createDemoClient(adminUrl ?? "");
    root = await mkdtemp(join(tmpdir(), "cl-creators-"));
    await demo.database.db.insert(schema.users).values({ email: "admin@example.com", name: "Admin", role: "admin" });
    await seedOnce(demo, ["ingest_shopify", "ingest_ads", "pull_engines"]);
  }, 180_000);

  afterAll(async () => {
    await demo.database.close();
    await rm(root, { recursive: true, force: true });
  });

  it("adds creators and code sales without moving any Revenue truth number, however often it runs", async () => {
    const before = await truth();
    expect(await seed()).toEqual({ creators: 5 });
    const board = await read();
    expect(Object.fromEntries(salesByCode(board))).toEqual({ MEERA10: 17, ARJUNTIA: 9, FARAH10: 0 });
    expect(board.deliverables).toHaveLength(8);
    expect(await truth()).toEqual(before);
    expect(await seed()).toEqual({ creators: 0 });
    expect(salesByCode(await read())).toEqual(salesByCode(board));
  });
});
