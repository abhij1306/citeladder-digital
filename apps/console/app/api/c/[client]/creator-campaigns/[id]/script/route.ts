import { AD_QUEUE, CREATOR_SCRIPT_JOB, creatorScriptResultSchema } from "@citeladder/core";
import { failCreatorScript, startCreatorScript } from "@citeladder/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { COPY_WAIT_MS } from "@/lib/ad-draft-api";
import { runWaitedJob } from "@/lib/agent-queue";
import { problem } from "@/lib/api";
import { creatorWrite } from "@/lib/creator-api";

const pending = () => NextResponse.json({ outcome: { kind: "pending" } });

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/creator-campaigns/[id]/script">) {
  return creatorWrite(
    request,
    { params: await context.params, schema: z.object({}).strict() },
    async ({ db, scope }, campaignId) => {
      const own = { clientId: scope.clientId, campaignId };
      const started = await startCreatorScript(db, { ...own, actor: scope.actor });
      if (started.kind === "not_found") return problem("not_found");
      if (started.kind === "busy") return pending();
      const request = { ...own, requestId: started.requestId };
      const jobId = `${CREATOR_SCRIPT_JOB}--${scope.clientId}--${campaignId}--${started.requestId}`;
      const job = { queue: AD_QUEUE, name: CREATOR_SCRIPT_JOB, data: request, jobId } as const;
      const answer = await runWaitedJob(process.env, job, COPY_WAIT_MS);
      switch (answer.kind) {
        case "finished": {
          const outcome = creatorScriptResultSchema.safeParse(answer.value);
          return outcome.success ? NextResponse.json({ outcome: outcome.data }) : pending();
        }
        case "pending":
          return pending();
        case "job_failed":
          await failCreatorScript(db, { ...request, reason: "The script job failed. Try again in a minute." });
          return problem("unavailable");
        case "unavailable":
          await failCreatorScript(db, { ...request, reason: "The job queue did not answer. Try again in a minute." });
          return problem("unavailable");
        default: {
          const unreachable: never = answer;
          return unreachable;
        }
      }
    },
  );
}
