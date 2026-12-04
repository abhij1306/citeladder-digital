import { AD_COPY_JOB, adCopyResultSchema } from "@citeladder/core";
import { failCopy, setCopyWriting } from "@citeladder/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { problem, readJson } from "@/lib/api";
import { COPY_WAIT_MS, draftRequest } from "@/lib/ad-draft-api";
import { runAdJob } from "@/lib/agent-queue";

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/ad-drafts/[id]/copy">) {
  const scoped = await draftRequest(await context.params);
  if (scoped.kind === "denied") return scoped.response;
  const body = await readJson(request, z.object({}).strict());
  if (body.kind === "denied") return body.response;
  const { db, client, draft } = scoped.scope;
  if (draft.copyState === "writing") return NextResponse.json({ outcome: { kind: "pending" } });
  const scope = { clientId: client.id, draftId: draft.id };
  await setCopyWriting(db, scope);
  const answer = await runAdJob(
    process.env,
    { name: AD_COPY_JOB, data: scope, jobId: `${AD_COPY_JOB}--${client.id}--${draft.id}--${Date.now()}` },
    COPY_WAIT_MS,
  );
  switch (answer.kind) {
    case "finished": {
      const outcome = adCopyResultSchema.safeParse(answer.value);
      return NextResponse.json({ outcome: outcome.success ? outcome.data : { kind: "pending" } });
    }
    case "pending":
      return NextResponse.json({ outcome: { kind: "pending" } });
    case "unavailable":
      await failCopy(db, { ...scope, reason: "The job queue did not answer. Try again in a minute." });
      return problem("unavailable");
    default: {
      const unreachable: never = answer;
      return unreachable;
    }
  }
}
