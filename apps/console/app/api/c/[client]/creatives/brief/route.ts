import { openCreativeBrief, schema } from "@citeladder/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { enqueueAgentRun } from "@/lib/agent-queue";
import { readJson } from "@/lib/api";
import type { BriefOutcome } from "@/lib/brief";
import { clientRequest } from "@/lib/insight-api";

async function requestBrief(clientId: string): Promise<BriefOutcome> {
  const queued = await enqueueAgentRun(process.env, {
    clientId,
    checkKey: "creative_fatigue",
    request: "creative_brief",
  });
  return queued.kind === "queued" ? { kind: "requested" } : { kind: "unavailable" };
}

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/creatives/brief">) {
  const scoped = await clientRequest((await context.params).client);
  if (scoped.kind === "denied") return scoped.response;
  const body = await readJson(request, z.object({}).strict());
  if (body.kind === "denied") return body.response;
  const { db, client, user } = scoped.scope;
  const open = await openCreativeBrief(db, client.id);
  const outcome: BriefOutcome = open === null ? await requestBrief(client.id) : { kind: "open", actionId: open };
  await db.insert(schema.auditLog).values({
    actor: user.email,
    verb: "creative_brief.request",
    target: `client:${client.id}`,
    payload: { outcome: outcome.kind },
  });
  return NextResponse.json({ outcome }, { status: outcome.kind === "unavailable" ? 503 : 200 });
}
