import { createHash } from "node:crypto";
import {
  landingPath,
  LANDING_CONVERSION_QUERY,
  LIMITS,
  OPEN_ACTION_STATUSES,
  OTHER_PAGES,
  PAGE_CHECK_EVIDENCE,
  pageReportSchema,
  siteHost,
  type ActionStatus,
  type CheckKey,
  type FindingSeverity,
  type Priority,
  type Proposal,
} from "@citeladder/core";
import { and, eq, inArray } from "drizzle-orm";
import type { Actor } from "./ad-drafts.ts";
import type { Database } from "./connection.ts";
import { actionEvents, actions, auditLog, pageAudits, pageFindings } from "./schema.ts";

export const PAGE_FIX_PREFIX = "page_check:";
const PAGE_FIX_CHECK: CheckKey = "paid_vs_ai_answers";
const PRIORITY_OF: Readonly<Record<FindingSeverity, Priority>> = { high: "high", medium: "medium", low: "low" };

export type PageFixResult =
  | { readonly kind: "sent"; readonly actionId: string }
  | { readonly kind: "open"; readonly actionId: string }
  | { readonly kind: "not_found" };

export function pageFixFingerprint({ url, key }: { readonly url: string; readonly key: string }): string {
  return `${PAGE_FIX_PREFIX}${key}:${createHash("sha256").update(pageAddress(url)).digest("hex").slice(0, 32)}`;
}

function pageAddress(url: string): string {
  return `${siteHost(new URL(url).hostname)}${measuredPage(url)}`;
}

function measuredPage(url: string): string {
  const { pathname } = new URL(url);
  const page = landingPath(pathname);
  return page === OTHER_PAGES ? pathname : page;
}

function cut(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function sendPageFix(
  db: Database,
  input: { readonly clientId: string; readonly findingId: string; readonly actor: Actor },
): Promise<PageFixResult> {
  const { clientId, findingId, actor } = input;
  return db.transaction(async (tx) => {
    const [found] = await tx
      .select({ finding: pageFindings, audit: pageAudits })
      .from(pageFindings)
      .innerJoin(
        pageAudits,
        and(eq(pageAudits.clientId, pageFindings.clientId), eq(pageAudits.id, pageFindings.auditId)),
      )
      .where(and(eq(pageFindings.clientId, clientId), eq(pageFindings.id, findingId)));
    const report = pageReportSchema.nullable().parse(found?.audit.report ?? null);
    if (found === undefined || report === null) return { kind: "not_found" };
    const { finding, audit } = found;
    const page = measuredPage(report.finalUrl);
    const address = cut(pageAddress(report.finalUrl), LIMITS.actionRefChars);
    const fingerprint = pageFixFingerprint({ url: report.finalUrl, key: finding.key });
    const proposal: Proposal = {
      type: "copy_change",
      executor: "manual_other",
      target: address,
      current: finding.problem,
      proposed: finding.fix,
    };
    const [created] = await tx
      .insert(actions)
      .values({
        clientId,
        checkKey: PAGE_FIX_CHECK,
        title: cut(`Fix a landing page: ${finding.problem}`, LIMITS.actionTitleChars),
        priority: PRIORITY_OF[finding.severity],
        estImpactPaiseMonth: null,
        impactKind: "conversion",
        confidence: "medium",
        finding: `${finding.problem} The page is ${address}.`,
        evidence: [
          {
            source: "sql",
            query: PAGE_CHECK_EVIDENCE,
            rows: 1,
            snapshot: [{ seen_on_the_page: finding.evidence }],
          },
        ],
        reasoning: [
          "A marketer checked this page and sent the problem for approval.",
          "The change is made by hand on the site. The result compares the page's conversion rate before and after.",
        ],
        proposal,
        measurement: {
          window_days: LIMITS.pageFixMeasureDays,
          metric: LANDING_CONVERSION_QUERY,
          query_id: LANDING_CONVERSION_QUERY,
          params: { page, goal: report.businessModel === "lead_gen" ? "generate_lead" : "purchase" },
        },
        fingerprint,
      })
      .onConflictDoNothing()
      .returning({ id: actions.id });
    if (created === undefined) {
      const [open] = await tx
        .select({ id: actions.id })
        .from(actions)
        .where(
          and(
            eq(actions.clientId, clientId),
            eq(actions.fingerprint, fingerprint),
            inArray(actions.status, [...OPEN_ACTION_STATUSES]),
          ),
        );
      if (open === undefined) throw new Error("page fix neither created nor open");
      return { kind: "open", actionId: open.id };
    }
    await tx.insert(actionEvents).values({
      clientId,
      actionId: created.id,
      type: "created",
      actor: actor.id,
      payload: { page_audit_id: audit.id },
    });
    await tx.insert(auditLog).values({
      actor: actor.email,
      verb: "page_audit.send_fix",
      target: `page_audit:${audit.id}`,
      payload: { clientId, action_id: created.id, finding: finding.key },
    });
    return { kind: "sent", actionId: created.id };
  });
}

export type PageFix = { readonly actionId: string; readonly status: ActionStatus };

export async function pageFixesFor(
  db: Database,
  input: { readonly clientId: string; readonly finalUrl: string; readonly keys: readonly string[] },
): Promise<ReadonlyMap<string, PageFix>> {
  const keyOf = new Map(input.keys.map((key) => [pageFixFingerprint({ url: input.finalUrl, key }), key]));
  if (keyOf.size === 0) return new Map();
  const rows = await db
    .select({ id: actions.id, status: actions.status, fingerprint: actions.fingerprint })
    .from(actions)
    .where(
      and(
        eq(actions.clientId, input.clientId),
        inArray(actions.fingerprint, [...keyOf.keys()]),
        inArray(actions.status, [...OPEN_ACTION_STATUSES]),
      ),
    );
  return new Map(
    rows.flatMap((row) => {
      const key = keyOf.get(row.fingerprint);
      return key === undefined ? [] : [[key, { actionId: row.id, status: row.status }] as const];
    }),
  );
}
