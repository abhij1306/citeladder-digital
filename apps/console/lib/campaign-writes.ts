import { blankToNull, type Fetch, type IdempotencyLedger, type WriteResult } from "@citeladder/adapters/kit";
import {
  listmonkHttpFromEnv,
  pauseCampaign,
  scheduleCampaign,
  sendTest,
  testRecipientsSchema,
  type EmailConsentCheck,
  type ListmonkConfig,
} from "@citeladder/adapters/listmonk";
import { localDateSchema, PLATFORMS, zonedInstant, type Logger, type Platform } from "@citeladder/core";
import { cleanTablesFor, consentGate, contactKeyer, type Database } from "@citeladder/db";
import { z } from "zod";
import type { EngineLinks } from "./campaigns";

export const CAMPAIGN_VERBS = ["schedule", "pause", "test"] as const;
export type CampaignVerb = (typeof CAMPAIGN_VERBS)[number];

const idempotencyKeySchema = z.uuid();
const LOCAL_TIME = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)$/;

export const changeSchemas = {
  schedule: z
    .object({ at: z.string().regex(LOCAL_TIME), key: idempotencyKeySchema })
    .transform((change) => ({ verb: "schedule" as const, ...change })),
  pause: z.object({ key: idempotencyKeySchema }).transform((change) => ({ verb: "pause" as const, ...change })),
  test: z
    .object({ to: testRecipientsSchema, key: idempotencyKeySchema })
    .transform((change) => ({ verb: "test" as const, ...change })),
} satisfies Record<CampaignVerb, z.ZodType>;

export type CampaignChange = z.output<(typeof changeSchemas)[CampaignVerb]>;

function decoded(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export const campaignRefSchema = z.string().transform((raw, context) => {
  const value = decoded(raw);
  const separator = value.indexOf(":");
  const platform = PLATFORMS.find((name) => name === value.slice(0, separator));
  const campaignId = value.slice(separator + 1);
  if (separator < 1 || platform === undefined || campaignId === "") {
    context.addIssue({ code: "custom", message: "expected platform:id" });
    return z.NEVER;
  }
  return { platform, campaignId };
});
export type CampaignRef = { readonly platform: Platform; readonly campaignId: string };

export type WriteOutcome =
  | WriteResult
  | { readonly kind: "not_connected" }
  | { readonly kind: "unsupported" }
  | { readonly kind: "past" }
  | { readonly kind: "failed" };

export type WriteDeps = {
  readonly env: NodeJS.ProcessEnv;
  readonly fetch: Fetch;
  readonly logger: Logger;
  readonly now: () => Date;
  readonly ledger: IdempotencyLedger;
  readonly consent: EmailConsentCheck;
};

export const NOBODY_CONSENTED: EmailConsentCheck = { withoutEmailConsent: (emails) => Promise.resolve(emails.length) };

export function storedEmailConsent(
  db: Database,
  input: { readonly clientId: string; readonly secret: string | undefined },
): EmailConsentCheck {
  const secret = blankToNull(input.secret);
  if (secret === null) return NOBODY_CONSENTED;
  return consentGate({ db, tables: cleanTablesFor(input.clientId), contactKey: contactKeyer(secret, input.clientId) });
}

export type WriteRequest = {
  readonly client: { readonly id: string; readonly timeZone: string };
  readonly ref: CampaignRef;
  readonly change: CampaignChange;
};

export type LinkedEngine = "LISTMONK" | "POSTIZ" | "N8N";

export function engineLinkBase(env: NodeJS.ProcessEnv, engine: LinkedEngine): string | null {
  const link = env[`${engine}_PUBLIC_URL`];
  return link === undefined ? blankToNull(env[`${engine}_BASE_URL`]) : blankToNull(link);
}

export function engineLinks(env: NodeJS.ProcessEnv, deps: Pick<WriteDeps, "fetch" | "logger">): EngineLinks {
  return {
    listmonk: engineLinkBase(env, "LISTMONK"),
    listmonkWrites: listmonkHttpFromEnv(env, deps) !== null,
    postiz: engineLinkBase(env, "POSTIZ"),
  };
}

export function localTimeToInstant(value: string, timeZone: string): Date | null {
  const match = LOCAL_TIME.exec(value);
  const date = localDateSchema.safeParse(match?.[1]);
  if (match === null || !date.success) return null;
  const minutes = Number(match[2]) * 60 + Number(match[3]);
  return zonedInstant(date.data, minutes, timeZone);
}

function listmonkChange(
  cfg: ListmonkConfig,
  input: { campaignId: number; change: CampaignChange; consent: EmailConsentCheck },
): Promise<WriteResult> {
  const { campaignId, change } = input;
  switch (change.verb) {
    case "schedule": {
      const sendAt = localTimeToInstant(change.at, cfg.timeZone) ?? cfg.now();
      return scheduleCampaign(cfg, { campaignId, sendAt, idempotencyKey: change.key }, input.consent);
    }
    case "pause":
      return pauseCampaign(cfg, { campaignId, idempotencyKey: change.key });
    case "test":
      return sendTest(cfg, { campaignId, to: change.to, idempotencyKey: change.key });
    default: {
      const unreachable: never = change;
      return unreachable;
    }
  }
}

function isPast(request: WriteRequest, now: Date): boolean {
  if (request.change.verb !== "schedule") return false;
  const sendAt = localTimeToInstant(request.change.at, request.client.timeZone);
  return sendAt === null || sendAt.getTime() <= now.getTime();
}

export async function writeCampaign(deps: WriteDeps, request: WriteRequest): Promise<WriteOutcome> {
  if (request.ref.platform !== "email") return { kind: "unsupported" };
  if (isPast(request, deps.now())) return { kind: "past" };
  const http = listmonkHttpFromEnv(deps.env, deps);
  if (http === null) return { kind: "not_connected" };
  if (!/^\d+$/.test(request.ref.campaignId)) {
    return { kind: "refused", note: "This campaign is not in the client's Listmonk." };
  }
  const cfg: ListmonkConfig = {
    http,
    clientSlug: request.client.id,
    timeZone: request.client.timeZone,
    now: deps.now,
    ledger: deps.ledger,
  };
  try {
    return await listmonkChange(cfg, {
      campaignId: Number(request.ref.campaignId),
      change: request.change,
      consent: deps.consent,
    });
  } catch (error) {
    deps.logger.error("listmonk write failed", {
      clientId: request.client.id,
      verb: request.change.verb,
      error: error instanceof Error ? error.message : String(error),
    });
    return { kind: "failed" };
  }
}
