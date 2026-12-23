import type { NewPageTest, PageTestUpdate } from "@citeladder/core";
import { schema, type Database } from "@citeladder/db";
import { eq } from "drizzle-orm";
import { clientScopedId } from "./competitors.ts";

type DemoTest = {
  readonly key: string;
  readonly test: NewPageTest;
  readonly results?: Extract<PageTestUpdate, { kind: "results" }>;
  readonly decision?: Omit<Extract<PageTestUpdate, { kind: "decision" }>, "kind">;
};

const DEMO_TESTS: readonly DemoTest[] = [
  {
    key: "delivery-date",
    test: {
      design: "before_after",
      hypothesis: "Showing the delivery date near the price will get more orders, because buyers keep asking about it.",
      change: "Delivery date by pincode under the price",
      page: "/products/baby-blanket-soft-toy-gift-set",
      goal: "purchase",
      startsOn: "2026-11-09",
      endsOn: "2026-11-22",
      liftPercent: 25,
    },
  },
  {
    key: "set-photo",
    test: {
      design: "entered",
      hypothesis: "A first photo that shows all five covers will get more orders, because buyers think they get one.",
      change: "First photo shows the full set",
      page: "/products/cushion-cover-set-of-5",
      goal: "purchase",
      startsOn: "2026-10-05",
      endsOn: "2026-11-01",
      liftPercent: 25,
      resultSource: "the theme's split test app",
    },
    results: {
      kind: "results",
      control: { sessions: 8_412, conversions: 236 },
      variant: { sessions: 8_377, conversions: 311 },
    },
    decision: { decision: "keep", note: "Use set photos first on every multi-piece product." },
  },
];

export async function seedDemoPageTests(db: Database, clientId: string): Promise<number> {
  const [owner] = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.role, "admin"))
    .orderBy(schema.users.createdAt)
    .limit(1);
  if (owner === undefined) return 0;
  const rows = await db
    .insert(schema.pageTests)
    .values(
      DEMO_TESTS.map(({ key, test, results, decision }) => ({
        ...test,
        id: clientScopedId(clientId, key),
        clientId,
        createdBy: owner.id,
        controlSessions: results?.control.sessions,
        controlConversions: results?.control.conversions,
        variantSessions: results?.variant.sessions,
        variantConversions: results?.variant.conversions,
        ...(decision === undefined
          ? {}
          : {
              decision: decision.decision,
              decisionNote: decision.note,
              decidedBy: owner.id,
              decidedAt: new Date("2026-11-03T06:30:00Z"),
            }),
      })),
    )
    .onConflictDoNothing()
    .returning({ id: schema.pageTests.id });
  return rows.length;
}
