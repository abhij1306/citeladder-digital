import { enabledChecks } from "@citeladder/db";
import { NextResponse } from "next/server";
import { agentQueue, queueRuns } from "@/lib/agent-queue";
import { authorize, problem, readJson } from "@/lib/api";
import { audit } from "@/lib/audit";
import { database } from "@/lib/db";
import { runRequestSchema } from "@/lib/settings";
import { routeClient } from "@/lib/settings-api";

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/runs">) {
  const auth = await authorize("marketer");
  if (auth.kind === "denied") return auth.response;
  const client = await routeClient((await context.params).client);
  if (client === undefined) return problem("not_found");
  const body = await readJson(request, runRequestSchema);
  if (body.kind === "denied") return body.response;
  const enabled = await enabledChecks(database(), client.id);
  const checks = body.data.checks === undefined ? enabled : [...new Set(body.data.checks)];
  if (checks.length === 0 || checks.some((check) => !enabled.includes(check))) return problem("conflict", ["checks"]);
  const queue = agentQueue(process.env);
  const outcome =
    queue === undefined ? "unavailable" : await queueRuns(queue, { clientId: client.id, checks, at: new Date() });
  await audit(database(), {
    actor: auth.user.email,
    verb: "agent.run_now",
    target: `client:${client.id}`,
    payload: { checks, outcome },
  });
  return outcome === "queued" ? NextResponse.json({ queued: checks }, { status: 202 }) : problem(outcome);
}
