import { AD_GENERATE_JOB, AD_QUEUE, adGenerateResultSchema, generateAllowance } from "@citeladder/core";
import { generationUsage, mediaGeneratorConfig } from "@citeladder/db";
import { NextResponse } from "next/server";
import { problem, readJson } from "@/lib/api";
import { draftRequest, GENERATE_WAIT_MS } from "@/lib/ad-draft-api";
import { generateSchema } from "@/lib/ad-drafts";
import { runWaitedJob } from "@/lib/agent-queue";

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/ad-drafts/[id]/generate">) {
  const scoped = await draftRequest(await context.params);
  if (scoped.kind === "denied") return scoped.response;
  const body = await readJson(request, generateSchema);
  if (body.kind === "denied") return body.response;
  const { db, client, draft, user } = scoped.scope;
  const [config, usage] = await Promise.all([
    mediaGeneratorConfig(db),
    generationUsage(db, { clientId: client.id, at: new Date() }),
  ]);
  const allowance = generateAllowance(config, usage);
  if (allowance.kind === "off") return problem("not_found");
  if (allowance.kind === "capped") return NextResponse.json({ outcome: allowance });
  const answer = await runWaitedJob(
    process.env,
    {
      queue: AD_QUEUE,
      name: AD_GENERATE_JOB,
      data: { clientId: client.id, draftId: draft.id, userId: user.id, note: body.data.note },
      jobId: `${AD_GENERATE_JOB}--${client.id}--${draft.id}--${Date.now()}`,
    },
    GENERATE_WAIT_MS,
  );
  if (answer.kind === "unavailable" || answer.kind === "job_failed") return problem("unavailable");
  const outcome = answer.kind === "finished" ? adGenerateResultSchema.safeParse(answer.value) : null;
  return NextResponse.json({ outcome: outcome?.success === true ? outcome.data : { kind: "pending" } });
}
