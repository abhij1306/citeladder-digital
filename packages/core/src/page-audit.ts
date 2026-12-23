import { z } from "zod";
import { BUSINESS_MODELS, clientSlugSchema } from "./domain.ts";
import { LIMITS } from "./limits.ts";

export const FINDING_AREAS = ["message", "trust", "speed", "mobile", "forms"] as const;
export type FindingArea = (typeof FINDING_AREAS)[number];
export const FINDING_SEVERITIES = ["high", "medium", "low"] as const;
export type FindingSeverity = (typeof FINDING_SEVERITIES)[number];
export const PAGE_AUDIT_STATUSES = ["running", "done", "failed"] as const;
export type PageAuditStatus = (typeof PAGE_AUDIT_STATUSES)[number];

export const PAGE_AUDIT_QUEUE = "page-audits";
export const PAGE_AUDIT_JOB = "audit_page";
export const pageAuditPayloadSchema = z.object({ clientId: clientSlugSchema, auditId: z.uuid() }).strict();
export type PageAuditPayload = z.infer<typeof pageAuditPayloadSchema>;

const PRIVATE_SUFFIXES = [".local", ".localhost", ".internal", ".lan", ".home", ".corp", ".intranet", ".arpa"];
const PUBLIC_HOST = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/;

export function isPublicHostName(host: string): boolean {
  return PUBLIC_HOST.test(host) && !PRIVATE_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

export function siteHost(host: string): string {
  return host.toLowerCase().replace(/^www\./, "");
}

export function auditableUrl(value: string): URL | null {
  const typed = value.trim();
  const address = /^[a-z][a-z0-9+.-]*:/i.test(typed) ? typed : `https://${typed}`;
  if (typed === "" || !URL.canParse(address)) return null;
  const url = new URL(address);
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username !== "" || url.password !== "" || url.port !== "") return null;
  if (!isPublicHostName(url.hostname)) return null;
  url.hash = "";
  return url.href.length > LIMITS.pageUrlChars ? null : url;
}

function transformed<T>(read: (value: string) => T | null) {
  return z.string().transform((value, context) => {
    const result = read(value);
    if (result !== null) return result;
    context.addIssue({ code: "custom", message: "not a public web address" });
    return z.NEVER;
  });
}

export const auditUrlSchema = transformed((value) => auditableUrl(value)?.href ?? null);
export const siteHostSchema = transformed((value) => {
  const url = auditableUrl(value);
  return url === null ? null : siteHost(url.hostname);
});

export const newPageAuditSchema = z.object({ url: auditUrlSchema }).strict();
export const newClientSiteSchema = z.object({ host: siteHostSchema }).strict();

const quoted = z.string().trim().min(1).max(LIMITS.pageFindingChars);

export const pageFindingSchema = z.object({
  key: z.string().regex(/^[a-z_]{3,40}$/),
  area: z.enum(FINDING_AREAS),
  severity: z.enum(FINDING_SEVERITIES),
  problem: quoted,
  evidence: quoted,
  fix: quoted,
});
export type PageFinding = z.infer<typeof pageFindingSchema>;

export const pageReportSchema = z.object({
  finalUrl: z.string(),
  businessModel: z.enum(BUSINESS_MODELS),
  title: z.string().nullable(),
  responseMs: z.number().int().nonnegative(),
  htmlBytes: z.number().int().nonnegative(),
  notChecked: z.array(z.object({ area: z.enum(FINDING_AREAS), reason: quoted })),
});
export type PageReport = z.infer<typeof pageReportSchema>;

export type PageAuditResult = { readonly report: PageReport; readonly findings: readonly PageFinding[] };
