import type { SocialPostRecord } from "@citeladder/adapters/postiz";
import type { ContactRecord, CrmRecord, SegmentRecord } from "@citeladder/adapters/twenty";
import type { CleanTables, Database } from "@citeladder/db";
import { RAW_BATCH } from "@citeladder/ingest";
import { sql } from "drizzle-orm";
import { newestConsentSet } from "./consent.ts";
import { excludedSet, isBoundedId, lastByKey } from "./refresh/values.ts";

export type CrmSocialSource = {
  readonly contacts: (() => AsyncIterable<CrmRecord>) | null;
  readonly social: ((since: Date) => AsyncIterable<SocialPostRecord>) | null;
};
export type CrmSocialSources = (client: { readonly clientId: string; readonly timeZone: string }) => CrmSocialSource;

export type CrmSocialResult =
  | { readonly kind: "skipped"; readonly reason: string }
  | {
      readonly kind: "synced";
      readonly contacts: number | "not_configured";
      readonly segments: number | "not_configured";
      readonly socialPosts: number | "not_configured";
    };

export const NO_CRM_SOCIAL: CrmSocialSource = { contacts: null, social: null };

async function writeContacts(db: Database, tables: CleanTables, rows: readonly ContactRecord[]): Promise<void> {
  if (rows.length === 0) return;
  await db
    .insert(tables.contacts)
    .values(
      lastByKey(rows, (row) => row.contactKey).map((row) => ({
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
      set: {
        segments: sql.raw(`excluded."${tables.contacts.segments.name}"`),
        ...newestConsentSet(tables.contacts, null),
      },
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
  const kept = input.measured ? ["postId"] : ["postId", "reach", "clicks"];
  await db
    .insert(input.tables.socialPosts)
    .values([...input.rows])
    .onConflictDoUpdate({
      target: input.tables.socialPosts.postId,
      set: excludedSet(input.tables.socialPosts, kept),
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

export async function pullCrmSocial(
  db: Database,
  tables: CleanTables,
  input: { readonly source: CrmSocialSource; readonly since: Date },
): Promise<CrmSocialResult> {
  const { contacts, social } = input.source;
  if (contacts === null && social === null) {
    return { kind: "skipped", reason: "no CRM or social engine is configured for this client" };
  }
  const [crm, posts] = await Promise.all([
    contacts === null ? null : syncContacts(db, { tables, pull: contacts }),
    social === null ? null : syncSocial(db, { tables, pull: () => social(input.since) }),
  ]);
  return {
    kind: "synced",
    contacts: crm?.contacts ?? "not_configured",
    segments: crm?.segments ?? "not_configured",
    socialPosts: posts ?? "not_configured",
  };
}
