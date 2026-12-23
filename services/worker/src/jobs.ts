import {
  addDays,
  agentRunPayloadSchema,
  clientSlugSchema,
  describeError,
  LIMITS,
  tagCompetitorAdPayloadSchema,
  localDate,
  skillRunPayloadSchema,
  zonedMidnight,
  directSourceJobSchema,
  type AgentRunPayload,
  type CheckKey,
  type DirectSourceJob,
  type Logger,
} from "@citeladder/core";
import type { AdTagger } from "@citeladder/agent-runtime";
import { cleanTablesFor, contactKeyer, matchLeads, type CleanTables, type Database } from "@citeladder/db";
import {
  INGEST_TARGETS,
  type AirbyteSyncs,
  type Ingestor,
  type IngestTarget,
  type RawRead,
  type SyncTracking,
} from "@citeladder/ingest";
import { UnrecoverableError } from "bullmq";
import { z } from "zod";
import { executeAction } from "./actions/execute.ts";
import { evaluateClientAlerts, sendDailySummary, sendTeamMessages, type TeamDeps } from "./alerts/jobs.ts";
import { measureAction } from "./actions/measure.ts";
import { actionJobPayloadSchema } from "./actions/store.ts";
import { sweepActions, type ActionJob } from "./actions/sweep.ts";
import type { ExecutionTargetSource } from "./actions/targets.ts";
import {
  directProbe,
  pullSource,
  startDirectPulls,
  testSource,
  type DirectSources,
  type PullSourceJob,
} from "./direct-sources.ts";
import { hasAdData } from "./agents/as-of.ts";
import { checksNeverRun, runAgentCheck, type AgentDeps } from "./agents/run.ts";
import { runSkillJob } from "./skills/run.ts";
import { activeClient, clientTimeZone } from "./clients.ts";
import { pullCrmLeads, type CrmLeadsResult } from "./crm-leads.ts";
import { tagCompetitorAd, tagUntaggedCompetitorAdsInTurn } from "./competitors.ts";
import { bringFormLeads } from "./form-leads.ts";
import { fixtureCrmSocial, pullCrmSocial, type CrmSocialResult, type CrmSocialSources } from "./crm-social.ts";
import {
  pullEngineFixtures,
  pullMessaging,
  type EngineFixtureSource,
  type EnginePullResult,
  type MessagingSources,
} from "./engines.ts";
import { campaignFingerprint, matchOrders } from "./match/job.ts";
import { refreshAds } from "./refresh/ads.ts";
import { refreshContacts, refreshOrders, refreshProducts, type RefreshScope } from "./refresh/shopify.ts";
import type { PullSource } from "@citeladder/adapters/competitor-ads";
import type { SaveCompetitorImage } from "./writers/competitor-images.ts";
import { pullCompetitorAds } from "./writers/competitor-pull.ts";
import { checkConnections, type ConnectionProbe } from "./writers/connections.ts";
import { attributeFlows } from "./writers/flow-attribution.ts";
import { updateSegmentMembership } from "./writers/segments.ts";
import { pullVisibility, type VisibilityReader } from "./writers/visibility.ts";
import { ingestAmazonSp, type AmazonSpConnect } from "./writers/amazon-sp.ts";
import { pullLandingPages, type Ga4Connect } from "./writers/landing-pages.ts";

export const JOB_NAMES = [
  "ingest_shopify",
  "ingest_ads",
  "ingest_wait",
  "test_source",
  "pull_source",
  "pull_engines",
  "pull_citeladder",
  "pull_competitor_ads",
  "check_connections",
  "update_segments",
  "attribute_flows",
  "refresh",
  "match_orders",
  "agent_run",
  "skill_run",
  "tag_competitor_ad",
  "actions_sweep",
  "execute_action",
  "measure_action",
  "ingest_amazon_sp",
  "evaluate_alerts",
  "daily_summary",
  "send_team_messages",
  "pull_ga4",
] as const;
export type JobName = (typeof JOB_NAMES)[number];

export const MATCH_LOOKBACK_DAYS = 7;
export const SYNC_POLL_MS = 60_000;
export const SYNC_MAX_POLLS = 120;

export const jobPayloadSchema = z.object({ clientId: clientSlugSchema, rematchAll: z.boolean().default(false) });
export type JobPayload = z.infer<typeof jobPayloadSchema>;

export type ChainInput = { readonly clientId: string; readonly after: string; readonly rematchAll: boolean };
export type Enqueue = (name: JobName, input: ChainInput) => Promise<void>;

const syncRunSchema = z.object({ connectionId: z.string().min(1), jobId: z.string().min(1) });
export const syncWaitPayloadSchema = z.object({
  clientId: clientSlugSchema,
  target: z.enum(INGEST_TARGETS),
  runs: z.array(syncRunSchema).min(1),
  polls: z.number().int().nonnegative(),
});
export type SyncWait = z.infer<typeof syncWaitPayloadSchema>;

export type FollowUp =
  | {
      readonly name: "agent_run";
      readonly jobId: string;
      readonly payload: { readonly clientId: string; readonly checkKey: CheckKey };
    }
  | { readonly name: "ingest_wait"; readonly jobId: string; readonly delayMs: number; readonly payload: SyncWait }
  | {
      readonly name: "pull_source";
      readonly jobId: string;
      readonly delayMs: number;
      readonly payload: PullSourceJob;
    }
  | { readonly name: "test_source"; readonly jobId: string; readonly payload: DirectSourceJob }
  | ActionJob;
export type EnqueueFollowUp = (job: FollowUp) => Promise<void>;

export type WriterSources = {
  readonly connectionProbe: ConnectionProbe;
  readonly citeladder: VisibilityReader | null;
  readonly competitorPulls: () => Promise<readonly PullSource[]>;
  readonly saveCompetitorImage: SaveCompetitorImage;
  readonly amazonSp: AmazonSpConnect;
  readonly ga4: Ga4Connect;
};

export type JobDeps = {
  readonly db: Database;
  readonly ingestor: Ingestor;
  readonly tracking: SyncTracking;
  readonly direct: DirectSources | null;
  readonly agents: AgentDeps;
  readonly tagger: AdTagger;
  readonly engineFixtures: EngineFixtureSource;
  readonly messagingSources: MessagingSources;
  readonly crmSocialSources: CrmSocialSources;
  readonly executionTargets: ExecutionTargetSource;
  readonly writers: WriterSources;
  readonly team: TeamDeps;
  readonly contactKeySecret: string;
  readonly enqueue: Enqueue;
  readonly followUp: EnqueueFollowUp;
  readonly logger: Logger;
  readonly now: () => Date;
};

export type JobCounts = Readonly<Record<string, number | string>>;
export type JobRun = {
  readonly name: JobName;
  readonly id: string;
  readonly payload: unknown;
  readonly retried: boolean;
};

const TARGET_OF_JOB: Readonly<Record<"ingest_shopify" | "ingest_ads", IngestTarget>> = {
  ingest_shopify: "shopify",
  ingest_ads: "ads",
};

type ClientRun = JobRun & JobPayload;

function syncWaitJobId(wait: SyncWait): string {
  const jobs = wait.runs.map((run) => run.jobId).toSorted((left, right) => left.localeCompare(right));
  return ["ingest_wait", wait.clientId, wait.target, jobs.join("_"), String(wait.polls)].join("--");
}

type IngestRun = ClientRun & { readonly target: IngestTarget };

async function ingest(deps: JobDeps, run: IngestRun): Promise<JobCounts> {
  const direct = await startDirectPulls(deps, run);
  if (direct !== null) return direct;
  return deps.tracking.kind === "airbyte"
    ? startSyncs(deps, { run, syncs: deps.tracking.syncs })
    : ingestFixture(deps, run);
}

async function startSyncs(
  deps: JobDeps,
  input: { readonly run: IngestRun; readonly syncs: AirbyteSyncs },
): Promise<JobCounts> {
  const { run } = input;
  const started = await input.syncs.start({ clientId: run.clientId, target: run.target });
  if (started.kind === "skipped") return { skipped: started.reason };
  const wait: SyncWait = { clientId: run.clientId, target: run.target, runs: [...started.runs], polls: 0 };
  await deps.followUp({ name: "ingest_wait", jobId: syncWaitJobId(wait), delayMs: SYNC_POLL_MS, payload: wait });
  if (started.notStarted.length > 0) {
    throw new Error(`Airbyte syncs did not start for ${started.notStarted.join(", ")}`);
  }
  return { airbyteJobs: started.runs.length };
}

async function waitForSyncs(deps: JobDeps, run: JobRun): Promise<JobCounts> {
  const wait = syncWaitPayloadSchema.parse(run.payload);
  if (deps.tracking.kind !== "airbyte") return { skipped: "INGEST_MODE is not airbyte" };
  const status = await deps.tracking.syncs.status(wait.runs);
  switch (status.kind) {
    case "running": {
      if (wait.polls + 1 >= SYNC_MAX_POLLS) {
        throw new UnrecoverableError(`Airbyte syncs still running after ${SYNC_MAX_POLLS} polls`);
      }
      const next = { ...wait, polls: wait.polls + 1 };
      await deps.followUp({ name: "ingest_wait", jobId: syncWaitJobId(next), delayMs: SYNC_POLL_MS, payload: next });
      return { running: status.runs.length, polls: next.polls };
    }
    case "succeeded":
      await deps.enqueue("refresh", { clientId: wait.clientId, after: run.id, rematchAll: false });
      return { synced: status.runs.length };
    case "failed":
      throw new Error(`Airbyte sync failed for ${status.failed.map((failed) => failed.connectionId).join(", ")}`);
    default: {
      const unreachable: never = status;
      return unreachable;
    }
  }
}

async function ingestFixture(deps: JobDeps, run: IngestRun): Promise<JobCounts> {
  const result = await deps.ingestor.ingest({ clientId: run.clientId, target: run.target });
  switch (result.kind) {
    case "skipped":
      return { skipped: result.reason };
    case "loaded":
      await deps.enqueue("refresh", { clientId: run.clientId, after: run.id, rematchAll: false });
      return result.streams;
    default: {
      const unreachable: never = result;
      return unreachable;
    }
  }
}

function rowsOf(read: RawRead): number | string {
  return read.kind === "missing" ? "missing" : read.rows;
}

async function refresh(deps: JobDeps, run: ClientRun): Promise<JobCounts> {
  const tables = cleanTablesFor(run.clientId);
  const scope: RefreshScope = {
    db: deps.db,
    clientId: run.clientId,
    tables,
    contactKey: contactKeyer(deps.contactKeySecret, run.clientId),
  };
  const before = await campaignFingerprint(deps.db, tables);
  const products = await refreshProducts(scope);
  const orders = await refreshOrders(scope);
  const contacts = await refreshContacts(scope);
  const ads = await refreshAds(scope);
  const rematchAll = run.retried || before !== (await campaignFingerprint(deps.db, tables));
  await Promise.all(
    (["match_orders", "update_segments", "attribute_flows"] as const).map((name) =>
      deps.enqueue(name, { clientId: run.clientId, after: run.id, rematchAll }),
    ),
  );
  return {
    products: rowsOf(products),
    orders: rowsOf(orders),
    contacts: rowsOf(contacts),
    metaAdDays: rowsOf(ads.meta),
    googleAdDays: rowsOf(ads.google),
    rematchAll: String(rematchAll),
  };
}

export function engineLookbackStart(now: Date, timeZone: string): Date {
  return zonedMidnight(addDays(localDate(now, timeZone), -LIMITS.engineLookbackDays), timeZone);
}

async function ingestAmazon(deps: JobDeps, run: ClientRun): Promise<JobCounts> {
  const timeZone = await clientTimeZone(deps.db, run.clientId);
  const today = localDate(deps.now(), timeZone);
  return ingestAmazonSp(
    { db: deps.db, connect: deps.writers.amazonSp, now: deps.now },
    {
      clientId: run.clientId,
      ordersSince: zonedMidnight(addDays(today, -LIMITS.amazonSpOrderLookbackDays), timeZone),
      settlementsSince: zonedMidnight(addDays(today, -LIMITS.amazonSpSettlementLookbackDays), timeZone),
    },
  );
}

type Loaded = readonly [EnginePullResult, CrmSocialResult, JobCounts];

async function loadEngines(deps: JobDeps, run: ClientRun, tables: CleanTables): Promise<Loaded> {
  const fixture = deps.engineFixtures(run.clientId);
  if (fixture !== null) {
    const loaded = await pullEngineFixtures(deps.db, tables, fixture);
    const flows = await pullCrmSocial(deps.db, tables, {
      source: fixtureCrmSocial(fixture.flows),
      since: deps.now(),
      logger: deps.logger,
    });
    return [loaded, flows, {}];
  }
  const timeZone = await clientTimeZone(deps.db, run.clientId);
  const client = { clientId: run.clientId, timeZone };
  const since = engineLookbackStart(deps.now(), timeZone);
  const source = deps.crmSocialSources(client);
  const crmSocial = await pullCrmSocial(deps.db, tables, { source, since, logger: deps.logger });
  const formLeads = await bringFormLeads(deps, { clientId: run.clientId, write: source.formLeads });
  const crmLeads = await pullCrmLeads(deps.db, {
    clientId: run.clientId,
    source: source.leads,
    now: deps.now(),
    logger: deps.logger,
  });
  const messaging = await pullMessaging(deps.db, tables, { sources: deps.messagingSources(client), since });
  return [messaging, crmSocial, { ...formLeads, ...crmLeadCounts(crmLeads) }];
}

function crmLeadCounts(result: CrmLeadsResult): JobCounts {
  if (result.kind === "not_a_lead_client") return {};
  if (typeof result.outcome === "string") return { crmLeads: result.outcome };
  const { leads, added, changed, removed } = result.outcome;
  return { crmLeads: leads, crmLeadsAdded: added, crmLeadsChanged: changed, crmLeadsRemoved: removed };
}

function countsOf(result: EnginePullResult | CrmSocialResult): JobCounts {
  if (result.kind === "skipped") return {};
  return Object.fromEntries(Object.entries(result).filter(([key]) => key !== "kind"));
}

async function pullEngines(deps: JobDeps, run: ClientRun): Promise<JobCounts> {
  const tables = cleanTablesFor(run.clientId);
  const before = await campaignFingerprint(deps.db, tables);
  const [messaging, crmSocial, crmLeads] = await loadEngines(deps, run, tables);
  if (messaging.kind === "skipped" && crmSocial.kind === "skipped") return { skipped: messaging.reason };
  if (run.retried || before !== (await campaignFingerprint(deps.db, tables))) {
    await deps.enqueue("match_orders", { clientId: run.clientId, after: run.id, rematchAll: true });
  }
  await Promise.all(
    (["update_segments", "attribute_flows"] as const).map((name) =>
      deps.enqueue(name, { clientId: run.clientId, after: run.id, rematchAll: false }),
    ),
  );
  const result = messaging.kind === "skipped" ? crmSocial.kind : messaging.kind;
  return { ...countsOf(messaging), ...countsOf(crmSocial), ...crmLeads, result };
}

async function matchThenStartChecks(deps: JobDeps, run: ClientRun): Promise<JobCounts> {
  const tables = cleanTablesFor(run.clientId);
  const leads = await matchLeads(deps.db, run.clientId);
  const matched = await matchOrders(deps.db, tables, {
    lookbackDays: MATCH_LOOKBACK_DAYS,
    now: deps.now(),
    all: run.rematchAll,
  });
  const first = (await hasAdData(deps.db, run.clientId))
    ? await checksNeverRun(deps.db, { clientId: run.clientId, catalog: deps.agents.catalog })
    : [];
  await Promise.all(
    first.map((checkKey) =>
      deps.followUp({
        name: "agent_run",
        jobId: `agent_run--${run.clientId}--${checkKey}--first-${deps.now().toISOString().slice(0, 10)}`,
        payload: { clientId: run.clientId, checkKey },
      }),
    ),
  );
  return { ...matched, leads, firstChecks: first.length };
}

async function runCheck(deps: JobDeps, payload: AgentRunPayload): Promise<JobCounts> {
  const tagged =
    payload.checkKey === "competitor_ads" ? await tagUntaggedCompetitorAdsInTurn(deps, payload.clientId) : 0;
  const counts = await runAgentCheck(deps, payload);
  return tagged === 0 ? counts : { ...counts, tagged };
}

async function pullThenTag(deps: JobDeps, clientId: string): Promise<JobCounts> {
  const { competitorPulls, saveCompetitorImage: saveImage } = deps.writers;
  const sources = await competitorPulls();
  const counts = await pullCompetitorAds(
    { db: deps.db, sources, saveImage, logger: deps.logger, now: deps.now },
    { clientId, timeZone: await clientTimeZone(deps.db, clientId) },
  );
  if ("skipped" in counts) return counts;
  return { ...counts, tagged: await tagUntaggedCompetitorAdsInTurn(deps, clientId) };
}

async function dispatch(deps: JobDeps, run: ClientRun): Promise<JobCounts> {
  switch (run.name) {
    case "ingest_shopify":
    case "ingest_ads":
      return ingest(deps, { ...run, target: TARGET_OF_JOB[run.name] });
    case "ingest_wait":
      return waitForSyncs(deps, run);
    case "test_source":
      return testSource(deps, { id: run.id, job: directSourceJobSchema.parse(run.payload) });
    case "pull_source":
      return pullSource(deps, run);
    case "pull_engines":
      return pullEngines(deps, run);
    case "pull_citeladder":
      return pullVisibility({ db: deps.db, citeladder: deps.writers.citeladder }, run.clientId);
    case "pull_competitor_ads":
      return pullThenTag(deps, run.clientId);
    case "update_segments":
      return updateSegmentMembership(deps.db, { clientId: run.clientId });
    case "attribute_flows":
      return attributeFlows(deps.db, {
        clientId: run.clientId,
        timeZone: await clientTimeZone(deps.db, run.clientId),
        now: deps.now(),
      });
    case "check_connections":
      return checkConnections(
        { db: deps.db, probe: directProbe({ ...deps, probe: deps.writers.connectionProbe }), now: deps.now },
        run.clientId,
      );
    case "refresh":
      return refresh(deps, run);
    case "match_orders":
      return matchThenStartChecks(deps, run);
    case "agent_run":
      return runCheck(deps, agentRunPayloadSchema.parse(run.payload));
    case "tag_competitor_ad":
      return tagCompetitorAd(deps, tagCompetitorAdPayloadSchema.parse(run.payload));
    case "skill_run":
      return runSkillJob(deps, skillRunPayloadSchema.parse(run.payload));
    case "actions_sweep":
      return sweepActions({ ...deps, queue: deps.followUp }, run.clientId);
    case "execute_action":
      return executeAction(deps, actionJobPayloadSchema.parse(run.payload));
    case "measure_action":
      return measureAction(deps, actionJobPayloadSchema.parse(run.payload));
    case "ingest_amazon_sp":
      return ingestAmazon(deps, run);
    case "evaluate_alerts":
      return evaluateClientAlerts(deps, run.clientId);
    case "daily_summary":
      return sendDailySummary(deps, run.clientId);
    case "send_team_messages":
      return sendTeamMessages(deps, run.clientId);
    case "pull_ga4":
      return pullLandingPages({ db: deps.db, ga4: deps.writers.ga4, now: deps.now }, run.clientId);
    default: {
      const unreachable: never = run.name;
      return unreachable;
    }
  }
}

export const MISSING_CLIENT = "client missing or archived";

function storableError(error: unknown): unknown {
  const reason = describeError(error);
  if (error instanceof Error && error.message === reason) return error;
  return error instanceof UnrecoverableError ? new UnrecoverableError(reason) : new Error(reason, { cause: error });
}

export async function runJob(deps: JobDeps, run: JobRun): Promise<JobCounts> {
  const payload = jobPayloadSchema.parse(run.payload);
  const { clientId } = payload;
  const fields = { job: run.name, jobId: run.id, clientId };
  const started = Date.now();
  deps.logger.info("job started", fields);
  if (!(await activeClient(deps.db, clientId))) {
    deps.logger.warn(`job skipped: ${MISSING_CLIENT}`, fields);
    return { skipped: MISSING_CLIENT };
  }
  try {
    const counts = await dispatch(deps, { ...run, ...payload });
    deps.logger.info("job finished", { ...fields, ...counts, ms: Date.now() - started });
    return counts;
  } catch (error) {
    deps.logger.error("job failed", { ...fields, error: describeError(error), ms: Date.now() - started });
    throw storableError(error);
  }
}
