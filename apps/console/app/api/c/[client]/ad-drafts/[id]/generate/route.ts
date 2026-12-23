import { AD_GENERATE_JOB, AD_VISUAL_QUEUE, adGenerateResultSchema, generateAllowance } from "@citeladder/core";
import { endVisual, generationUsage, mediaGeneratorConfig, startVisual } from "@citeladder/db";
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
  const scope = { clientId: client.id, draftId: draft.id };
  const requestId = await startVisual(db, scope);
  if (requestId === null) return NextResponse.json({ outcome: { kind: "pending" } });
  const answer = await runWaitedJob(
    process.env,
    {
      queue: AD_VISUAL_QUEUE,
      name: AD_GENERATE_JOB,
      data: { ...scope, requestId, userId: user.id, note: body.data.note, startAssetId: body.data.start_asset_id },
      jobId: `${AD_GENERATE_JOB}--${client.id}--${draft.id}--${requestId}`,
    },
    GENERATE_WAIT_MS,
  );
  if (answer.kind === "unavailable" && answer.mayBeQueued === true) {
    return NextResponse.json({ outcome: { kind: "pending" } });
  }
  if (answer.kind === "unavailable" || answer.kind === "job_failed") {
    await endVisual(db, { ...scope, requestId, error: "The visual could not be made. Try again in a minute." });
    return problem("unavailable");
  }
  const outcome = answer.kind === "finished" ? adGenerateResultSchema.safeParse(answer.value) : null;
  return NextResponse.json({ outcome: outcome?.success === true ? outcome.data : { kind: "pending" } });
}
