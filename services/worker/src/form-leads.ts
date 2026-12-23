import { AD_PLATFORMS, describeError, LEAD_FORM_NAMES, LIMITS, type AdPlatform, type FormLead } from "@citeladder/core";
import { leadFormSyncOf, recordLeadFormRead } from "@citeladder/db";
import { readFormLeads } from "@citeladder/ingest";
import type { CrmSocialSource } from "./crm-social.ts";
import type { JobCounts, JobDeps } from "./jobs.ts";

type FormDeps = Pick<JobDeps, "db" | "direct" | "logger" | "now">;
type Read =
  | { readonly kind: "read"; readonly leads: readonly FormLead[] }
  | { readonly kind: "not_connected" }
  | { readonly kind: "failed"; readonly note: string };

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

async function readPlatform(
  deps: FormDeps,
  input: { readonly clientId: string; readonly platform: AdPlatform; readonly since: Date },
): Promise<Read> {
  if (deps.direct === null) return { kind: "not_connected" };
  try {
    const leads = await readFormLeads(deps.direct.access, input);
    return leads === null ? { kind: "not_connected" } : { kind: "read", leads };
  } catch (error) {
    const note = `${LEAD_FORM_NAMES[input.platform]}s were not read: ${describeError(error)}`;
    deps.logger.error("lead forms not read", { clientId: input.clientId, platform: input.platform, error: note });
    return { kind: "failed", note };
  }
}

export async function bringFormLeads(
  deps: FormDeps,
  input: { readonly clientId: string; readonly write: CrmSocialSource["formLeads"] },
): Promise<JobCounts> {
  const { clientId, write } = input;
  const sync = await leadFormSyncOf(deps.db, clientId);
  if (sync === null) return {};
  const stop = async (note: string): Promise<JobCounts> => {
    await recordLeadFormRead(deps.db, { clientId, readAt: null, note });
    return { formLeads: "failed" };
  };
  if (write === null) return stop("Twenty is not set up for this client");
  const startedAt = deps.now();
  const since =
    sync.readAt === null
      ? new Date(sync.enabledAt.getTime() - LIMITS.formLeadBackfillDays * DAY_MS)
      : new Date(sync.readAt.getTime() - LIMITS.formLeadOverlapHours * HOUR_MS);
  const reads = await Promise.all(AD_PLATFORMS.map((platform) => readPlatform(deps, { clientId, platform, since })));
  if (reads.every((read) => read.kind === "not_connected")) return stop("No Meta or Google Ads account is connected");
  const notes = reads.flatMap((read) => (read.kind === "failed" ? [read.note] : []));
  try {
    const counts = await write(reads.flatMap((read) => (read.kind === "read" ? read.leads : [])));
    const refused = counts.refused === 0 ? [] : [`Twenty refused ${counts.refused} of the form leads`];
    const note = [...notes, ...refused].join(". ");
    await recordLeadFormRead(deps.db, {
      clientId,
      readAt: notes.length === 0 ? startedAt : null,
      note: note === "" ? null : note,
    });
    return { formLeadsAdded: counts.added, formLeadsKnown: counts.known, formLeadsRefused: counts.refused };
  } catch (error) {
    deps.logger.error("form leads not saved in the CRM", { clientId, error: describeError(error) });
    return stop(`Twenty did not take the leads: ${describeError(error)}`);
  }
}
