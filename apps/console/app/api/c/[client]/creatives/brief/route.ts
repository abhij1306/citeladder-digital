import { creativeBriefState, type BriefState } from "@citeladder/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { agentQueue, queueCreativeBrief } from "@/lib/agent-queue";
import { problem, readJson } from "@/lib/api";
import { audit } from "@/lib/audit";
import type { BriefOutcome } from "@/lib/brief";
import { clientRequest } from "@/lib/insight-api";

type BriefAnswer = BriefOutcome | { readonly kind: "unavailable" };

async function requestBrief(clientId: string): Promise<BriefAnswer> {
  const queue = agentQueue(process.env);
  if (queue === undefined) return { kind: "unavailable" };
  const queued = await queueCreativeBrief(queue, clientId);
  return { kind: queued === "queued" ? "requested" : queued };
}

async function outcomeOf(state: BriefState, clientId: string): Promise<BriefAnswer> {
  switch (state.kind) {
    case "open":
    case "disabled":
    case "running":
      return state;
    case "ready":
      return requestBrief(clientId);
    default: {
      const unreachable: never = state;
      return unreachable;
    }
  }
}

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/creatives/brief">) {
  const scoped = await clientRequest((await context.params).client);
  if (scoped.kind === "denied") return scoped.response;
  const body = await readJson(request, z.object({}).strict());
  if (body.kind === "denied") return body.response;
  const { db, client, user } = scoped.scope;
  const outcome = await outcomeOf(await creativeBriefState(db, client.id), client.id);
  await audit(db, {
    actor: user.email,
    verb: "creative_brief.request",
    target: `client:${client.id}`,
    payload: { outcome: outcome.kind },
  });
  return outcome.kind === "unavailable" ? problem("unavailable") : NextResponse.json({ outcome });
}
