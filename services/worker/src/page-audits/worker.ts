import { auditPage, fetchPage, PageRefusedError, type FetchDeps } from "@citeladder/adapters/page-audit";
import {
  PAGE_AUDIT_QUEUE,
  pageAuditPayloadSchema,
  siteHost,
  type Logger,
  type PageAuditPayload,
} from "@citeladder/core";
import {
  activeClientById,
  failPageAudit,
  finishPageAudit,
  listClientSites,
  runningPageAudit,
  type Database,
} from "@citeladder/db";
import { Worker, type ConnectionOptions } from "bullmq";

const UNREADABLE = "The page could not be read.";
const PARALLEL_PAGES = 2;

export type PageAuditDeps = {
  readonly db: Database;
  readonly logger: Logger;
  readonly now: () => Date;
  readonly network?: Omit<FetchDeps, "allowedHost">;
};

export async function runPageAudit(deps: PageAuditDeps, ref: PageAuditPayload): Promise<void> {
  const [audit, client, sites] = await Promise.all([
    runningPageAudit(deps.db, ref),
    activeClientById(deps.db, ref.clientId),
    listClientSites(deps.db, ref.clientId),
  ]);
  if (audit === undefined || client === undefined) return;
  try {
    const page = await fetchPage(audit.url, {
      ...deps.network,
      allowedHost: (host) => sites.includes(siteHost(host)),
    });
    await finishPageAudit(deps.db, { ...ref, result: auditPage(page, client.businessModel), now: deps.now() });
  } catch (error) {
    const refused = error instanceof PageRefusedError;
    deps.logger.warn("page audit failed", { client: ref.clientId, audit: ref.auditId, error: String(error) });
    await failPageAudit(deps.db, { ...ref, error: refused ? error.message : UNREADABLE, now: deps.now() });
  }
}

export function createPageAuditWorker(
  settings: { readonly connection: ConnectionOptions; readonly prefix: string },
  deps: PageAuditDeps,
): Worker {
  return new Worker(PAGE_AUDIT_QUEUE, (job) => runPageAudit(deps, pageAuditPayloadSchema.parse(job.data)), {
    connection: settings.connection,
    prefix: settings.prefix,
    concurrency: PARALLEL_PAGES,
  });
}
