import { schema } from "@citeladder/db";
import {
  eachRawBatch,
  RAW_START,
  rawChange,
  rawTableName,
  type RawChange,
  type RawMark,
  type RawRead,
  type RawRow,
  type RawStreamName,
} from "@citeladder/ingest";
import { and, eq, sql } from "drizzle-orm";
import type { RefreshScope } from "./shopify.ts";

export const FULL_READ_HOURS = 24;

type Visit = (rows: readonly RawRow[]) => Promise<void>;
type ReadStream = (name: RawStreamName, visit: Visit) => Promise<RawRead>;
export type StreamReader = { readonly whole: ReadStream; readonly fresh: ReadStream };
export type StreamGroup = { readonly records: RawStreamName; readonly lookups: readonly RawStreamName[] };

type StreamPlan = { readonly change: RawChange; readonly from: RawMark };
type FinishedRead = { readonly name: RawStreamName; readonly from: RawMark; readonly mark: RawMark };

const { rawReads } = schema;

async function planRead(scope: RefreshScope, name: RawStreamName): Promise<StreamPlan> {
  const [last] = await scope.db
    .select({
      mark: { at: rawReads.readToAt, id: rawReads.readToId, rows: rawReads.rowsRead },
      due: sql<boolean>`${rawReads.readFromStartAt} <= now() - make_interval(hours => ${FULL_READ_HOURS})`,
    })
    .from(rawReads)
    .where(and(eq(rawReads.clientId, scope.clientId), eq(rawReads.stream, rawTableName(name))));
  const stream = { slug: scope.clientId, name };
  if (last === undefined || last.due) {
    const change = await rawChange(scope.db, stream, RAW_START);
    return { change: change === "missing" ? change : "rewritten", from: RAW_START };
  }
  const change = await rawChange(scope.db, stream, last.mark);
  return { change, from: change === "rewritten" ? RAW_START : last.mark };
}

async function saveRead(scope: RefreshScope, { name, from, mark }: FinishedRead): Promise<void> {
  const position = { readToAt: mark.at, readToId: mark.id, rowsRead: mark.rows };
  await scope.db
    .insert(rawReads)
    .values({ clientId: scope.clientId, stream: rawTableName(name), ...position, readFromStartAt: sql`now()` })
    .onConflictDoUpdate({
      target: [rawReads.clientId, rawReads.stream],
      set: from.rows === 0 ? { ...position, readFromStartAt: sql`now()` } : position,
    });
}

function isIdle(plan: StreamPlan): boolean {
  return plan.change === "none" || plan.change === "missing";
}

export async function refreshStreams(
  scope: RefreshScope,
  group: StreamGroup,
  refresh: (read: StreamReader) => Promise<RawRead>,
): Promise<RawRead> {
  const [records, lookups] = await Promise.all([
    planRead(scope, group.records),
    Promise.all(group.lookups.map((name) => planRead(scope, name))),
  ]);
  if (records.change === "none" && lookups.every(isIdle)) return { kind: "read", rows: 0, mark: records.from };

  const finished: FinishedRead[] = [];
  const readFrom = async (name: RawStreamName, from: RawMark, visit: Visit) => {
    const read = await eachRawBatch(scope.db, { slug: scope.clientId, name, from }, visit);
    if (read.kind === "read") finished.push({ name, from, mark: read.mark });
    return read;
  };
  const lookupsUnchanged = () =>
    lookups.every(isIdle) &&
    finished.every(({ name, mark }) => {
      const plan = lookups[group.lookups.indexOf(name)];
      return plan === undefined || plan.from.rows === mark.rows;
    });
  const result = await refresh({
    whole: (name, visit) => readFrom(name, RAW_START, visit),
    fresh: (name, visit) => readFrom(name, lookupsUnchanged() ? records.from : RAW_START, visit),
  });
  await Promise.all(finished.map((read) => saveRead(scope, read)));
  return result;
}
