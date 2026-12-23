import {
  auditableUrl,
  LIMITS,
  pageReportSchema,
  siteHost,
  type FindingSeverity,
  type PageAuditResult,
} from "@citeladder/core";
import { and, asc, count, desc, eq, gt, inArray, isNotNull, sql } from "drizzle-orm";
import type { Database } from "./connection.ts";
import { clientSites, competitors, pageAudits, pageFindings } from "./schema.ts";

export type PageAuditRow = typeof pageAudits.$inferSelect;
export type PageFindingRow = typeof pageFindings.$inferSelect;
export type FindingCounts = Readonly<Record<FindingSeverity, number>>;
export type PageAuditSummary = { readonly audit: PageAuditRow; readonly counts: FindingCounts };

const HOUR_MS = 3_600_000;
const STOPPED = "The check did not finish. Run it again.";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

function lockSites(tx: Tx, clientId: string) {
  const key = `page-audits:${clientId}`;
  return tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
}

export async function listClientSites(db: Database, clientId: string): Promise<readonly string[]> {
  const rows = await db
    .select({ host: clientSites.host })
    .from(clientSites)
    .where(eq(clientSites.clientId, clientId))
    .orderBy(asc(clientSites.host));
  return rows.map((row) => row.host);
}

const sameSite = ({ left, right }: { readonly left: string; readonly right: string }) =>
  left === right || left.endsWith(`.${right}`) || right.endsWith(`.${left}`);

async function competitorSites(db: Database | Tx, clientId: string): Promise<readonly string[]> {
  const rows = await db
    .select({ website: competitors.website })
    .from(competitors)
    .where(and(eq(competitors.clientId, clientId), isNotNull(competitors.website)));
  return rows.flatMap(({ website }) => {
    const url = auditableUrl(website ?? "");
    return url === null ? [] : [siteHost(url.hostname)];
  });
}

const isCompetitor = (rivals: readonly string[], host: string) =>
  rivals.some((rival) => sameSite({ left: rival, right: host }));

export async function auditableSites(db: Database, clientId: string): Promise<readonly string[]> {
  const [sites, rivals] = await Promise.all([listClientSites(db, clientId), competitorSites(db, clientId)]);
  return sites.filter((host) => !isCompetitor(rivals, host));
}

export type AddSiteResult = "added" | "competitor" | "full";

export function addClientSite(
  db: Database,
  input: { readonly clientId: string; readonly host: string },
): Promise<AddSiteResult> {
  const { clientId, host } = input;
  return db.transaction(async (tx) => {
    await lockSites(tx, clientId);
    if (isCompetitor(await competitorSites(tx, clientId), host)) return "competitor";
    const known = await tx
      .select({ host: clientSites.host })
      .from(clientSites)
      .where(eq(clientSites.clientId, clientId));
    if (known.some((site) => site.host === host)) return "added";
    if (known.length >= LIMITS.clientSites) return "full";
    await tx.insert(clientSites).values({ clientId, host });
    return "added";
  });
}

export async function removeClientSite(
  db: Database,
  input: { readonly clientId: string; readonly host: string },
): Promise<boolean> {
  const removed = await db
    .delete(clientSites)
    .where(and(eq(clientSites.clientId, input.clientId), eq(clientSites.host, input.host)))
    .returning({ host: clientSites.host });
  return removed.length > 0;
}

export type StartAuditResult =
  | { readonly kind: "started"; readonly auditId: string }
  | { readonly kind: "unknown_site"; readonly host: string }
  | { readonly kind: "competitor" }
  | { readonly kind: "too_many" };

export function startPageAudit(
  db: Database,
  input: { readonly clientId: string; readonly url: string; readonly userId: string; readonly now: Date },
): Promise<StartAuditResult> {
  const { clientId, url, userId, now } = input;
  const host = siteHost(new URL(url).hostname);
  return db.transaction(async (tx) => {
    await lockSites(tx, clientId);
    if (isCompetitor(await competitorSites(tx, clientId), host)) return { kind: "competitor" };
    const [site] = await tx
      .select({ host: clientSites.host })
      .from(clientSites)
      .where(and(eq(clientSites.clientId, clientId), eq(clientSites.host, host)));
    if (site === undefined) return { kind: "unknown_site", host };
    const [recent] = await tx
      .select({ audits: count() })
      .from(pageAudits)
      .where(and(eq(pageAudits.clientId, clientId), gt(pageAudits.createdAt, new Date(now.getTime() - HOUR_MS))));
    if ((recent?.audits ?? 0) >= LIMITS.pageAuditsPerHour) return { kind: "too_many" };
    const [audit] = await tx
      .insert(pageAudits)
      .values({ clientId, url, requestedBy: userId, createdAt: now })
      .returning({ id: pageAudits.id });
    if (audit === undefined) throw new Error("page audit not created");
    return { kind: "started", auditId: audit.id };
  });
}

type AuditRef = { readonly clientId: string; readonly auditId: string };

const running = (ref: AuditRef) =>
  and(eq(pageAudits.clientId, ref.clientId), eq(pageAudits.id, ref.auditId), eq(pageAudits.status, "running"));

export async function runningPageAudit(db: Database, ref: AuditRef): Promise<PageAuditRow | undefined> {
  const [audit] = await db.select().from(pageAudits).where(running(ref));
  return audit;
}

export function finishPageAudit(
  db: Database,
  input: AuditRef & { readonly result: PageAuditResult; readonly now: Date },
): Promise<boolean> {
  const { clientId, auditId, result, now } = input;
  return db.transaction(async (tx) => {
    const finished = await tx
      .update(pageAudits)
      .set({ status: "done", report: result.report, finishedAt: now })
      .where(running(input))
      .returning({ id: pageAudits.id });
    if (finished.length === 0) return false;
    if (result.findings.length > 0) {
      await tx
        .insert(pageFindings)
        .values(result.findings.map((finding, position) => ({ ...finding, clientId, auditId, position })));
    }
    return true;
  });
}

export async function failPageAudit(
  db: Database,
  input: AuditRef & { readonly error: string; readonly now: Date },
): Promise<void> {
  await db
    .update(pageAudits)
    .set({ status: "failed", error: input.error.slice(0, LIMITS.pageFindingChars), finishedAt: input.now })
    .where(running(input));
}

function current(audit: PageAuditRow, now: Date): PageAuditRow {
  const stale = now.getTime() - audit.createdAt.getTime() > LIMITS.pageAuditStaleMinutes * 60_000;
  const read = { ...audit, report: pageReportSchema.nullable().parse(audit.report) };
  return read.status === "running" && stale ? { ...read, status: "failed", error: STOPPED } : read;
}

export async function listPageAudits(
  db: Database,
  input: { readonly clientId: string; readonly now: Date },
): Promise<readonly PageAuditSummary[]> {
  const audits = await db
    .select()
    .from(pageAudits)
    .where(eq(pageAudits.clientId, input.clientId))
    .orderBy(desc(pageAudits.createdAt), desc(pageAudits.id))
    .limit(LIMITS.pageAuditsShown);
  if (audits.length === 0) return [];
  const counts = await db
    .select({ auditId: pageFindings.auditId, severity: pageFindings.severity, findings: count() })
    .from(pageFindings)
    .where(
      and(
        eq(pageFindings.clientId, input.clientId),
        inArray(
          pageFindings.auditId,
          audits.map((audit) => audit.id),
        ),
      ),
    )
    .groupBy(pageFindings.auditId, pageFindings.severity);
  return audits.map((audit) => {
    const of = (severity: FindingSeverity) =>
      counts.find((row) => row.auditId === audit.id && row.severity === severity)?.findings ?? 0;
    return {
      audit: current(audit, input.now),
      counts: { high: of("high"), medium: of("medium"), low: of("low") },
    };
  });
}

export async function pageAuditById(
  db: Database,
  input: AuditRef & { readonly now: Date },
): Promise<{ readonly audit: PageAuditRow; readonly findings: readonly PageFindingRow[] } | undefined> {
  const [audit] = await db
    .select()
    .from(pageAudits)
    .where(and(eq(pageAudits.clientId, input.clientId), eq(pageAudits.id, input.auditId)));
  if (audit === undefined) return undefined;
  const findings = await db
    .select()
    .from(pageFindings)
    .where(and(eq(pageFindings.clientId, input.clientId), eq(pageFindings.auditId, audit.id)))
    .orderBy(asc(pageFindings.position));
  return { audit: current(audit, input.now), findings };
}
