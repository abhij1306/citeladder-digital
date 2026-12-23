import { queueTestMessage } from "@citeladder/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { connectionQueue, queueTeamMessages } from "@/lib/agent-queue";
import { recipientRequest } from "@/lib/alert-api";
import { testMessage } from "@/lib/alerts";
import { problem, readJson } from "@/lib/api";
import { audit } from "@/lib/audit";
import { database } from "@/lib/db";

export async function POST(
  request: Request,
  context: RouteContext<"/api/c/[client]/alert-recipients/[recipient]/test">,
) {
  const scoped = await recipientRequest(await context.params);
  if (scoped.kind === "denied") return scoped.response;
  const body = await readJson(request, z.object({}));
  if (body.kind === "denied") return body.response;
  const { user, client, recipientId } = scoped.scope;
  const queue = connectionQueue(process.env);
  if (queue === undefined) return problem("unavailable");
  const now = new Date();
  const queued = await queueTestMessage(
    database(),
    { clientId: client.id, id: recipientId },
    { message: testMessage(client.name), now },
  );
  if (queued === "not_found") return problem("not_found");
  if (queued === "sent_just_now") return problem("conflict", ["test"]);
  await audit(database(), {
    actor: user.email,
    verb: "alert_recipient.test",
    target: `alert_recipient:${client.id}:${recipientId}`,
    payload: {},
  });
  const outcome = await queueTeamMessages(queue, { clientId: client.id, at: now });
  return NextResponse.json({ queue: outcome }, { status: 202 });
}
