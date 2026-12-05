import {
  CAMPAIGN_VERBS,
  CAMPAIGN_WRITE_JOB,
  campaignBodySchemas,
  campaignRefParamSchema,
  clientSlugSchema,
} from "@citeladder/core";
import { activeClientById } from "@citeladder/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { authorize, problem, readJson } from "@/lib/api";
import { database } from "@/lib/db";
import { queuedRunner, requestEngineWrite } from "@/lib/engine-writes";

const verbSchema = z.enum(CAMPAIGN_VERBS);

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/campaigns/[ref]/[verb]">) {
  const auth = await authorize("marketer");
  if (auth.kind === "denied") return auth.response;
  const params = await context.params;
  const slug = clientSlugSchema.safeParse(params.client);
  const ref = campaignRefParamSchema.safeParse(params.ref);
  const verb = verbSchema.safeParse(params.verb);
  if (!slug.success || !ref.success || !verb.success) return problem("not_found");
  const db = database();
  const client = await activeClientById(db, slug.data);
  if (client === undefined) return problem("not_found");
  const body = await readJson(request, campaignBodySchemas[verb.data]);
  if (body.kind === "denied") return body.response;
  const outcome = await requestEngineWrite(
    { db, run: queuedRunner(process.env) },
    {
      job: CAMPAIGN_WRITE_JOB,
      payload: {
        clientId: client.id,
        actor: auth.user.email,
        requestedAt: new Date().toISOString(),
        ref: ref.data,
        change: body.data,
      },
    },
  );
  return NextResponse.json({ outcome });
}
