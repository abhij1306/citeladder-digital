import { inBatches, LIMITS, type BusinessModel, type PeriodRange } from "@citeladder/core";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "./connection.ts";
import { leadKpis, type LeadKpis } from "./lead-insights.ts";
import { adDataThrough, cleanObject, homeKpis, type InsightQuery, type KpiPair } from "./insights.ts";
import { actions, connections } from "./schema.ts";

export type ClientResults =
  | (KpiPair & { readonly model: "ecommerce" })
  | { readonly model: "lead_gen"; readonly hasLeads: boolean; readonly kpis: LeadKpis; readonly previous: LeadKpis };

export type OverviewQuery = InsightQuery & {
  readonly previous: PeriodRange;
  readonly businessModel: BusinessModel;
};

export type ClientOverview = {
  readonly results: ClientResults;
  readonly clientId: string;
  readonly adsThrough: string | null;
  readonly highPriority: number;
  readonly brokenConnections: number;
};

const presentSchema = z.object({ present: z.boolean() });

async function clientHasLeads(db: Database, clientId: string): Promise<boolean> {
  const [row] = await db.execute(sql`select exists (select 1 from ${cleanObject(clientId, "leads")}) as present`);
  return presentSchema.parse(row).present;
}

async function clientResults(db: Database, query: OverviewQuery): Promise<ClientResults> {
  switch (query.businessModel) {
    case "ecommerce":
      return { model: "ecommerce", ...(await homeKpis(db, query)) };
    case "lead_gen": {
      const [hasLeads, kpis, previous] = await Promise.all([
        clientHasLeads(db, query.clientId),
        leadKpis(db, query),
        leadKpis(db, { ...query, period: query.previous }),
      ]);
      return { model: "lead_gen", hasLeads, kpis, previous };
    }
    default: {
      const unreachable: never = query.businessModel;
      return unreachable;
    }
  }
}

async function clientTotals(db: Database, query: OverviewQuery) {
  const [results, adsThrough] = await Promise.all([clientResults(db, query), adDataThrough(db, query.clientId)]);
  return { clientId: query.clientId, results, adsThrough };
}

const count = sql<number>`count(*)::int`;

export async function clientsOverview(db: Database, queries: readonly OverviewQuery[]): Promise<ClientOverview[]> {
  const ids = queries.map((query) => query.clientId);
  const [high, broken, totals] = await Promise.all([
    db
      .select({ clientId: actions.clientId, count })
      .from(actions)
      .where(and(inArray(actions.clientId, ids), eq(actions.status, "to_review"), eq(actions.priority, "high")))
      .groupBy(actions.clientId),
    db
      .select({ clientId: connections.clientId, count })
      .from(connections)
      .where(and(inArray(connections.clientId, ids), eq(connections.state, "attention")))
      .groupBy(connections.clientId),
    inBatches(
      queries,
      (batch) => Promise.all(batch.map((query) => clientTotals(db, query))),
      LIMITS.overviewClientsAtOnce,
    ),
  ]);
  const highOf = new Map(high.map((row) => [row.clientId, row.count]));
  const brokenOf = new Map(broken.map((row) => [row.clientId, row.count]));
  return totals.map((row) => ({
    ...row,
    highPriority: highOf.get(row.clientId) ?? 0,
    brokenConnections: brokenOf.get(row.clientId) ?? 0,
  }));
}
