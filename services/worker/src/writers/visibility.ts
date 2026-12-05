import type { VisibilityRun } from "@citeladder/adapters/citeladder";
import { addDays, LIMITS } from "@citeladder/core";
import { cleanTablesFor, connectionRefs, type Database } from "@citeladder/db";
import { sql } from "drizzle-orm";

export type VisibilityReader = (input: {
  readonly projectId: string;
  readonly week: string | null;
}) => Promise<VisibilityRun | null>;

export type VisibilityCounts = Readonly<Record<string, number | string>>;

export const NO_CITELADDER_CONNECTION = "no CiteLadder connection";
export const CITELADDER_NOT_CONFIGURED = "CITELADDER_API_BASE or CITELADDER_API_TOKEN is not set";

async function projectRuns(read: VisibilityReader, projectId: string): Promise<VisibilityRun[]> {
  const latest = await read({ projectId, week: null });
  if (latest === null) return [];
  const earlier = Array.from({ length: LIMITS.visibilityWeeks - 1 }, (_, index) =>
    addDays(latest.week, -7 * (index + 1)),
  );
  const runs = await Promise.all(earlier.map((week) => read({ projectId, week })));
  return [latest, ...runs.filter((run): run is VisibilityRun => run !== null)];
}

function fitsKey(text: string): boolean {
  return Buffer.byteLength(text) <= LIMITS.externalIdBytes;
}

function rowsOf(runs: readonly VisibilityRun[]) {
  return runs.flatMap((run) =>
    run.topics.map((topic) => ({
      topic: topic.topic,
      week: run.week,
      mentionRate: topic.mentionRate,
      ownedCitationRate: topic.ownedCitationRate,
      topCompetitor: topic.topCompetitor !== null && fitsKey(topic.topCompetitor) ? topic.topCompetitor : null,
      competitorRate: topic.competitorRate,
    })),
  );
}

type VisibilityRow = ReturnType<typeof rowsOf>[number];

function mean(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0) / values.length;
}

function merged(first: VisibilityRow, group: readonly VisibilityRow[]): VisibilityRow {
  const rates = group.flatMap((row) => (row.competitorRate === null ? [] : [row.competitorRate]));
  const leader = group.reduce((best, row) => ((row.competitorRate ?? -1) > (best.competitorRate ?? -1) ? row : best));
  return {
    topic: first.topic,
    week: first.week,
    mentionRate: mean(group.map((row) => row.mentionRate)),
    ownedCitationRate: mean(group.map((row) => row.ownedCitationRate)),
    topCompetitor: leader.topCompetitor,
    competitorRate: rates.length === 0 ? null : mean(rates),
  };
}

export function mergeProjects(rows: readonly VisibilityRow[]): VisibilityRow[] {
  const groups = new Map<string, VisibilityRow[]>();
  for (const row of rows) {
    const key = `${row.topic}|${row.week}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups.values()].flatMap((group) => {
    const [first] = group;
    return first === undefined ? [] : [merged(first, group)];
  });
}

export async function pullVisibility(
  deps: { readonly db: Database; readonly citeladder: VisibilityReader | null },
  clientId: string,
): Promise<VisibilityCounts> {
  const projects = await connectionRefs(deps.db, { clientId, kind: "citeladder" });
  if (projects.length === 0) return { skipped: NO_CITELADDER_CONNECTION };
  const read = deps.citeladder;
  if (read === null) return { skipped: CITELADDER_NOT_CONFIGURED };
  const settled = await Promise.allSettled(projects.map((projectId) => projectRuns(read, projectId)));
  const failed = settled.flatMap((result) => (result.status === "rejected" ? [result.reason] : []));
  if (failed.length === projects.length) throw failed[0];
  const runs = settled.flatMap((result) => (result.status === "fulfilled" ? result.value : []));
  const rows = rowsOf(runs);
  const fitting = rows.filter((row) => fitsKey(row.topic));
  const kept = mergeProjects(fitting);
  if (kept.length > 0) {
    const table = cleanTablesFor(clientId).visibilityWeekly;
    await deps.db
      .insert(table)
      .values(kept)
      .onConflictDoUpdate({
        target: [table.topic, table.week],
        set: {
          mentionRate: sql`excluded.mention_rate`,
          ownedCitationRate: sql`excluded.owned_citation_rate`,
          topCompetitor: sql`excluded.top_competitor`,
          competitorRate: sql`excluded.competitor_rate`,
        },
      });
  }
  return {
    projects: projects.length,
    projectsFailed: failed.length,
    weeks: new Set(runs.map((run) => run.week)).size,
    topics: kept.length,
    topicsTooLong: rows.length - fitting.length,
  };
}
