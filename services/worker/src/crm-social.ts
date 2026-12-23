import type { FlowStepDay, FlowSummary } from "@citeladder/adapters/n8n";
import type { SocialPostRecord } from "@citeladder/adapters/postiz";
import type { ContactRecord, CrmLeads, CrmRecord, FormLeadCounts, SegmentRecord } from "@citeladder/adapters/twenty";
import { describeError, inBatches, type FormLead, type Logger } from "@citeladder/core";
import type { CleanTables, Database } from "@citeladder/db";
import { RAW_BATCH } from "@citeladder/ingest";
import { notInArray, sql } from "drizzle-orm";
import { newestConsentSet } from "./consent.ts";
import { excludedSet, inContactKeyOrder, isBoundedId, lastByKey, rowChanges } from "./refresh/values.ts";

export type CrmSocialSource = {
  readonly contacts: (() => AsyncIterable<CrmRecord>) | null;
  readonly social: ((since: Date) => AsyncIterable<SocialPostRecord>) | null;
  readonly flows: ((since: Date) => AsyncIterable<FlowRecord>) | null;
  readonly leads: (() => Promise<CrmLeads>) | null;
  readonly formLeads: ((leads: readonly FormLead[]) => Promise<FormLeadCounts>) | null;
};
export type FlowListed = FlowSummary & { readonly kind: "flow" };
export type FlowListing = { readonly kind: "flows"; readonly flows: readonly FlowSummary[] };
export type FlowRecord = FlowStepDay | FlowListing;
export type CrmSocialSources = (client: { readonly clientId: string; readonly timeZone: string }) => CrmSocialSource;

export type CrmSocialResult =
  | { readonly kind: "skipped"; readonly reason: string }
  | {
      readonly kind: "synced";
      readonly contacts: Outcome<number>;
      readonly segments: Outcome<number>;
      readonly socialPosts: Outcome<number>;
      readonly flowSteps: Outcome<number>;
    };

export const NO_CRM_SOCIAL: CrmSocialSource = {
  contacts: null,
  social: null,
  flows: null,
  leads: null,
  formLeads: null,
};

async function* replay<T>(items: Promise<readonly T[]>): AsyncGenerator<T> {
  for (const item of await items) yield item;
}

export function fixtureCrmSocial(records: readonly (FlowStepDay | FlowListed)[]): CrmSocialSource {
  if (records.length === 0) return NO_CRM_SOCIAL;
  const listing: FlowListing = { kind: "flows", flows: records.filter((record) => record.kind === "flow") };
  const steps = records.filter((record): record is FlowStepDay => record.kind !== "flow");
  return { ...NO_CRM_SOCIAL, flows: () => replay(Promise.resolve<readonly FlowRecord[]>([listing, ...steps])) };
}

async function writeContacts(db: Database, tables: CleanTables, rows: readonly ContactRecord[]): Promise<void> {
  if (rows.length === 0) return;
  const set = {
    segments: sql.raw(`excluded."${tables.contacts.segments.name}"`),
    ...newestConsentSet(tables.contacts, null),
  };
  await db
    .insert(tables.contacts)
    .values(
      inContactKeyOrder(rows).map((row) => ({
        contactKey: row.contactKey,
        emailOptIn: row.emailOptIn,
        waOptIn: row.waOptIn,
        consentAt: row.consentAt === null ? null : new Date(row.consentAt),
        consentSource: row.consentSource,
        segments: [...row.segments],
      })),
    )
    .onConflictDoUpdate({
      target: tables.contacts.contactKey,
      set,
      setWhere: rowChanges(tables.contacts, set),
    });
}

async function writeSegments(db: Database, tables: CleanTables, rows: readonly SegmentRecord[]): Promise<void> {
  const bounded = rows.filter((row) => isBoundedId(row.segmentId));
  if (bounded.length === 0) return;
  await db
    .insert(tables.segments)
    .values(bounded.map((row) => ({ segmentId: row.segmentId, name: row.name, rule: row.rule, size: row.size })))
    .onConflictDoUpdate({
      target: tables.segments.segmentId,
      set: Object.fromEntries(
        (["name", "rule", "size"] as const).map((key) => [key, sql.raw(`excluded."${tables.segments[key].name}"`)]),
      ),
    });
}

async function syncContacts(
  db: Database,
  input: { readonly tables: CleanTables; readonly pull: () => AsyncIterable<CrmRecord> },
): Promise<{ contacts: number; segments: number }> {
  let batch: ContactRecord[] = [];
  const segments: SegmentRecord[] = [];
  let contacts = 0;
  for await (const record of input.pull()) {
    switch (record.kind) {
      case "contact":
        batch.push(record);
        contacts += 1;
        break;
      case "segment":
        segments.push(record);
        break;
      default: {
        const unreachable: never = record;
        return unreachable;
      }
    }
    if (batch.length >= RAW_BATCH) {
      await writeContacts(db, input.tables, batch);
      batch = [];
    }
  }
  await writeContacts(db, input.tables, batch);
  await writeSegments(db, input.tables, segments);
  return { contacts, segments: segments.length };
}

type PostRow = {
  postId: string;
  channel: string;
  scheduledAt: Date;
  publishedAt: Date | null;
  reach?: number | null;
  clicks?: number | null;
};

function postRow(record: SocialPostRecord): PostRow {
  const row = {
    postId: record.postId,
    channel: record.channel,
    scheduledAt: new Date(record.scheduledAt),
    publishedAt: record.publishedAt === null ? null : new Date(record.publishedAt),
  };
  return record.stats.kind === "measured" ? { ...row, reach: record.stats.reach, clicks: record.stats.clicks } : row;
}

async function writePosts(
  db: Database,
  input: { readonly tables: CleanTables; readonly rows: readonly PostRow[]; readonly measured: boolean },
): Promise<void> {
  if (input.rows.length === 0) return;
  const table = input.tables.socialPosts;
  const stats = Object.fromEntries(
    (["reach", "clicks"] as const).map((key) => {
      const column = `"${table[key].name}"`;
      return [key, sql.raw(`coalesce(excluded.${column}, social_posts.${column})`)];
    }),
  );
  await db
    .insert(input.tables.socialPosts)
    .values([...input.rows])
    .onConflictDoUpdate({
      target: input.tables.socialPosts.postId,
      set: {
        ...excludedSet(table, ["postId", "title", "campaignRef", "reach", "clicks"]),
        ...(input.measured ? stats : {}),
      },
    });
}

async function syncSocial(
  db: Database,
  input: { readonly tables: CleanTables; readonly pull: () => AsyncIterable<SocialPostRecord> },
): Promise<number> {
  const rows: SocialPostRecord[] = [];
  for await (const record of input.pull()) {
    if (isBoundedId(record.postId)) rows.push(record);
  }
  const unique = lastByKey(rows, (row) => row.postId);
  const measured = unique.filter((row) => row.stats.kind === "measured").map(postRow);
  const unmeasured = unique.filter((row) => row.stats.kind !== "measured").map(postRow);
  await Promise.all([
    writePosts(db, { tables: input.tables, rows: measured, measured: true }),
    writePosts(db, { tables: input.tables, rows: unmeasured, measured: false }),
  ]);
  return unique.length;
}

async function writeFlows(db: Database, tables: CleanTables, listed: readonly FlowSummary[]): Promise<void> {
  const rows = lastByKey(
    listed.filter((flow) => isBoundedId(flow.flowRef) && isBoundedId(flow.workflowId)),
    (flow) => flow.flowRef,
  );
  if (rows.length === 0) {
    await db.delete(tables.flows);
    return;
  }
  await db
    .insert(tables.flows)
    .values(
      rows.map((flow) => ({
        flowRef: flow.flowRef,
        workflowId: flow.workflowId,
        name: flow.name,
        template: flow.template,
        active: flow.active,
        params: flow.params,
        syncedAt: new Date(),
      })),
    )
    .onConflictDoUpdate({ target: tables.flows.flowRef, set: excludedSet(tables.flows, ["flowRef"]) });
  await db.delete(tables.flows).where(
    notInArray(
      tables.flows.flowRef,
      rows.map((flow) => flow.flowRef),
    ),
  );
}

async function syncFlowSteps(
  db: Database,
  input: { readonly tables: CleanTables; readonly pull: () => AsyncIterable<FlowRecord> },
): Promise<number> {
  const rows: FlowStepDay[] = [];
  for await (const record of input.pull()) {
    if (record.kind === "flows") await writeFlows(db, input.tables, record.flows);
    else if (isBoundedId(record.flowRef) && isBoundedId(record.stepRef)) rows.push(record);
  }
  const unique = lastByKey(rows, (row) => `${row.flowRef}\u0000${row.stepRef}\u0000${row.date}`);
  const table = input.tables.flowStepsDaily;
  await db.transaction((tx) =>
    inBatches(unique, (batch) =>
      tx
        .insert(table)
        .values(
          batch.map((row) => ({
            flowRef: row.flowRef,
            stepRef: row.stepRef,
            date: row.date,
            entered: row.entered,
            completed: row.completed,
          })),
        )
        .onConflictDoUpdate({
          target: [table.flowRef, table.stepRef, table.date],
          set: Object.fromEntries(
            (["entered", "completed"] as const).map((key) => [key, sql.raw(`excluded."${table[key].name}"`)]),
          ),
        }),
    ),
  );
  return unique.length;
}

export type Outcome<T> = T | "not_configured" | "failed";

export async function guarded<T>(
  logger: Logger,
  input: { readonly engine: string; readonly work: (() => Promise<T>) | null },
): Promise<Outcome<T>> {
  if (input.work === null) return "not_configured";
  try {
    return await input.work();
  } catch (error) {
    logger.error("engine pull failed", { engine: input.engine, error: describeError(error) });
    return "failed";
  }
}

export async function pullCrmSocial(
  db: Database,
  tables: CleanTables,
  input: { readonly source: CrmSocialSource; readonly since: Date; readonly logger: Logger },
): Promise<CrmSocialResult> {
  const { contacts, social, flows } = input.source;
  if (contacts === null && social === null && flows === null) {
    return { kind: "skipped", reason: "no CRM, social or flow engine is configured for this client" };
  }
  const crm = await guarded(input.logger, {
    engine: "twenty",
    work: contacts === null ? null : () => syncContacts(db, { tables, pull: contacts }),
  });
  const posts = await guarded(input.logger, {
    engine: "postiz",
    work: social === null ? null : () => syncSocial(db, { tables, pull: () => social(input.since) }),
  });
  const flowSteps = await guarded(input.logger, {
    engine: "n8n",
    work: flows === null ? null : () => syncFlowSteps(db, { tables, pull: () => flows(input.since) }),
  });
  return {
    kind: "synced",
    contacts: typeof crm === "string" ? crm : crm.contacts,
    segments: typeof crm === "string" ? crm : crm.segments,
    socialPosts: posts,
    flowSteps,
  };
}
