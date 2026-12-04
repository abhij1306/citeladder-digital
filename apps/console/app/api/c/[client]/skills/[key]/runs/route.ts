import { skillInputValuesSchema, skillKeySchema } from "@citeladder/core";
import { failQueuedSkillRun, requestSkillRun, skillInputsOf } from "@citeladder/db";
import { NextResponse } from "next/server";
import { agentQueue, queueSkillRun } from "@/lib/agent-queue";
import { problem, readJson } from "@/lib/api";
import { clientRequest } from "@/lib/insight-api";
import { inrPerUsd, runBodySchema } from "@/lib/skills";

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/skills/[key]/runs">) {
  const params = await context.params;
  const scoped = await clientRequest(params.client);
  if (scoped.kind === "denied") return scoped.response;
  const key = skillKeySchema.safeParse(params.key);
  if (!key.success) return problem("not_found");
  const body = await readJson(request, runBodySchema);
  if (body.kind === "denied") return body.response;
  const { db, client, user } = scoped.scope;
  const skillInputs = await skillInputsOf(db, key.data);
  if (skillInputs === undefined) return problem("not_found");
  const inputs = skillInputValuesSchema(skillInputs).safeParse(body.data.inputs);
  if (!inputs.success) {
    const fields = inputs.error.issues.map((issue) => `inputs.${issue.path.map(String).join(".")}`);
    return problem("invalid", [...new Set(fields)]);
  }
  const now = new Date();
  const outcome = await requestSkillRun(db, {
    clientId: client.id,
    skillKey: key.data,
    inputs: inputs.data,
    startedBy: { id: user.id, email: user.email },
    timeZone: client.timeZone,
    now,
    inrPerUsd: inrPerUsd(),
  });
  if (outcome.kind === "refused") {
    return NextResponse.json(
      { error: { code: "conflict" }, refused: { reason: outcome.reason, message: outcome.message } },
      { status: 409 },
    );
  }
  const queue = agentQueue(process.env);
  const queued =
    queue === undefined ? "unavailable" : await queueSkillRun(queue, { clientId: client.id, runId: outcome.runId });
  if (queued === "queued") return NextResponse.json({ run_id: outcome.runId, status: "queued" }, { status: 202 });
  await failQueuedSkillRun(db, {
    clientId: client.id,
    runId: outcome.runId,
    error: queued === "unavailable" ? "the job queue is not configured" : "the job queue did not confirm the run",
    now,
  });
  return problem(queued);
}
