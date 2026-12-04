import {
  addDays,
  clientSlugSchema,
  DEFAULT_TIMEZONE,
  LIMITS,
  localDate,
  zonedMidnight,
  type Logger,
} from "@citeladder/core";
import { cleanTablesFor, schema, type CleanTables, type Database } from "@citeladder/db";
import type { Ingestor, IngestTarget, RawRead } from "@citeladder/ingest";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { contactKeyer } from "./contact-key.ts";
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

export const JOB_NAMES = ["ingest_shopify", "ingest_ads", "pull_engines", "refresh", "match_orders"] as const;
export type JobName = (typeof JOB_NAMES)[number];

export const MATCH_LOOKBACK_DAYS = 7;

export const jobPayloadSchema = z.object({ clientId: clientSlugSchema, rematchAll: z.boolean().default(false) });
export type JobPayload = z.infer<typeof jobPayloadSchema>;

export type ChainInput = { readonly clientId: string; readonly after: string; readonly rematchAll: boolean };
export type Enqueue = (name: JobName, input: ChainInput) => Promise<void>;

export type JobDeps = {
  readonly db: Database;
  readonly ingestor: Ingestor;
  readonly engineFixtures: EngineFixtureSource;
  readonly messagingSources: MessagingSources;
  readonly crmSocialSources: CrmSocialSources;
  readonly contactKeySecret: string;
  readonly enqueue: Enqueue;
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

const INGEST_TARGETS: Readonly<Record<"ingest_shopify" | "ingest_ads", IngestTarget>> = {
  ingest_shopify: "shopify",
  ingest_ads: "ads",
};

async function activeClient(db: Database, clientId: string): Promise<boolean> {
  const [row] = await db
    .select({ active: schema.clients.active })
    .from(schema.clients)
    .where(eq(schema.clients.id, clientId));
  return row?.active === true;
}

type ClientRun = JobRun & JobPayload;

async function ingest(deps: JobDeps, run: ClientRun & { readonly target: IngestTarget }): Promise<JobCounts> {
  const result = await deps.ingestor.ingest({ clientId: run.clientId, target: run.target });
  switch (result.kind) {
    case "skipped":
      return { skipped: result.reason };
    case "loaded":
      await deps.enqueue("refresh", { clientId: run.clientId, after: run.id, rematchAll: false });
      return result.streams;
    case "synced":
      await deps.enqueue("refresh", { clientId: run.clientId, after: run.id, rematchAll: false });
      return { airbyteJobs: result.jobIds.length };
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
  await deps.enqueue("match_orders", { clientId: run.clientId, after: run.id, rematchAll });
  return {
    products: rowsOf(products),
    orders: rowsOf(orders),
    contacts: rowsOf(contacts),
    metaAdDays: rowsOf(ads.meta),
    googleAdDays: rowsOf(ads.google),
    rematchAll: String(rematchAll),
  };
}

async function clientTimeZone(db: Database, clientId: string): Promise<string> {
  const [row] = await db
    .select({ timezone: schema.clients.timezone })
    .from(schema.clients)
    .where(eq(schema.clients.id, clientId));
  return row?.timezone ?? DEFAULT_TIMEZONE;
}

export function engineLookbackStart(now: Date, timeZone: string): Date {
  return zonedMidnight(addDays(localDate(now, timeZone), -LIMITS.engineLookbackDays), timeZone);
}

type Loaded = readonly [EnginePullResult, CrmSocialResult];

async function loadEngines(deps: JobDeps, run: ClientRun, tables: CleanTables): Promise<Loaded> {
  const fixture = deps.engineFixtures(run.clientId);
  if (fixture !== null) {
    const loaded = await pullEngineFixtures(deps.db, tables, fixture);
    const flows = await pullCrmSocial(deps.db, tables, {
      source: fixtureCrmSocial(fixture.flows),
      since: deps.now(),
      logger: deps.logger,
    });
    return [loaded, flows];
  }
  const timeZone = await clientTimeZone(deps.db, run.clientId);
  const client = { clientId: run.clientId, timeZone };
  const since = engineLookbackStart(deps.now(), timeZone);
  const crmSocial = await pullCrmSocial(deps.db, tables, {
    source: deps.crmSocialSources(client),
    since,
    logger: deps.logger,
  });
  const messaging = await pullMessaging(deps.db, tables, { sources: deps.messagingSources(client), since });
  return [messaging, crmSocial];
}

function countsOf(result: EnginePullResult | CrmSocialResult): JobCounts {
  if (result.kind === "skipped") return {};
  return Object.fromEntries(Object.entries(result).filter(([key]) => key !== "kind"));
}

async function pullEngines(deps: JobDeps, run: ClientRun): Promise<JobCounts> {
  const tables = cleanTablesFor(run.clientId);
  const before = await campaignFingerprint(deps.db, tables);
  const [messaging, crmSocial] = await loadEngines(deps, run, tables);
  if (messaging.kind === "skipped" && crmSocial.kind === "skipped") return { skipped: messaging.reason };
  if (run.retried || before !== (await campaignFingerprint(deps.db, tables))) {
    await deps.enqueue("match_orders", { clientId: run.clientId, after: run.id, rematchAll: true });
  }
  const result = messaging.kind === "skipped" ? crmSocial.kind : messaging.kind;
  return { ...countsOf(messaging), ...countsOf(crmSocial), result };
}

async function dispatch(deps: JobDeps, run: ClientRun): Promise<JobCounts> {
  switch (run.name) {
    case "ingest_shopify":
    case "ingest_ads":
      return ingest(deps, { ...run, target: INGEST_TARGETS[run.name] });
    case "pull_engines":
      return pullEngines(deps, run);
    case "refresh":
      return refresh(deps, run);
    case "match_orders":
      return matchOrders(deps.db, cleanTablesFor(run.clientId), {
        lookbackDays: MATCH_LOOKBACK_DAYS,
        now: deps.now(),
        all: run.rematchAll,
      });
    default: {
      const unreachable: never = run.name;
      return unreachable;
    }
  }
}

export const MISSING_CLIENT = "client missing or archived";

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
    deps.logger.error("job failed", { ...fields, error: String(error), ms: Date.now() - started });
    throw error;
  }
}
