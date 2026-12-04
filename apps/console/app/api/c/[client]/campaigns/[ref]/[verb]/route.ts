import { memoryLedger } from "@citeladder/adapters/kit";
import { clientSlugSchema, createLogger } from "@citeladder/core";
import { activeClientById, schema } from "@citeladder/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { authorize, problem, readJson } from "@/lib/api";
import {
  CAMPAIGN_VERBS,
  campaignRefSchema,
  changeSchemas,
  storedEmailConsent,
  writeCampaign,
  type CampaignChange,
} from "@/lib/campaign-writes";
import { database } from "@/lib/db";

const ledger = memoryLedger();
const logger = createLogger("console:campaign-writes");
const verbSchema = z.enum(CAMPAIGN_VERBS);

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/campaigns/[ref]/[verb]">) {
  const auth = await authorize("marketer");
  if (auth.kind === "denied") return auth.response;
  const params = await context.params;
  const slug = clientSlugSchema.safeParse(params.client);
  const ref = campaignRefSchema.safeParse(params.ref);
  const verb = verbSchema.safeParse(params.verb);
  if (!slug.success || !ref.success || !verb.success) return problem("not_found");
  const db = database();
  const client = await activeClientById(db, slug.data);
  if (client === undefined) return problem("not_found");
  const body = await readJson(request, changeSchemas[verb.data]);
  if (body.kind === "denied") return body.response;
  const change: CampaignChange = body.data;
  const outcome = await writeCampaign(
    {
      env: process.env,
      fetch,
      logger,
      now: () => new Date(),
      ledger,
      consent: storedEmailConsent(db, { clientId: client.id, secret: process.env["CONTACT_KEY_SECRET"] }),
    },
    { client: { id: client.id, timeZone: client.timezone }, ref: ref.data, change },
  );
  await db.insert(schema.auditLog).values({
    actor: auth.user.email,
    verb: `campaign.${verb.data}`,
    target: `campaign:${client.id}:${ref.data.platform}:${ref.data.campaignId}`,
    payload: { outcome: outcome.kind },
  });
  return NextResponse.json({ outcome });
}
