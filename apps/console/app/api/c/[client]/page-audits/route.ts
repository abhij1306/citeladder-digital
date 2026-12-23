import { newPageAuditSchema, PAGE_AUDIT_JOB, PAGE_AUDIT_QUEUE } from "@citeladder/core";
import { failPageAudit, startPageAudit } from "@citeladder/db";
import { NextResponse } from "next/server";
import { runWaitedJob } from "@/lib/agent-queue";
import { problem, readJson } from "@/lib/api";
import { audit } from "@/lib/audit";
import { clientRequest } from "@/lib/insight-api";

const AUDIT_WAIT_MS = 20_000;
const NOT_RUN = {
  unavailable: "The job queue did not answer. Try again in a minute.",
  job_failed: "The check stopped before it finished. Try again in a minute.",
} as const;

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/page-audits">) {
  const scoped = await clientRequest((await context.params).client);
  if (scoped.kind === "denied") return scoped.response;
  const body = await readJson(request, newPageAuditSchema);
  if (body.kind === "denied") return body.response;
  const { db, client, user } = scoped.scope;
  const { url } = body.data;
  const started = await startPageAudit(db, { clientId: client.id, url, userId: user.id, now: new Date() });
  if (started.kind !== "started") return NextResponse.json(started);
  const { auditId } = started;
  await audit(db, {
    actor: user.email,
    verb: "page_audit.create",
    target: `page_audit:${auditId}`,
    payload: { clientId: client.id, url },
  });
  const answer = await runWaitedJob(
    process.env,
    {
      queue: PAGE_AUDIT_QUEUE,
      name: PAGE_AUDIT_JOB,
      data: { clientId: client.id, auditId },
      jobId: `${PAGE_AUDIT_JOB}--${auditId}`,
    },
    AUDIT_WAIT_MS,
  );
  if (answer.kind === "unavailable" || answer.kind === "job_failed") {
    await failPageAudit(db, { clientId: client.id, auditId, error: NOT_RUN[answer.kind], now: new Date() });
    return problem("unavailable");
  }
  return NextResponse.json(started, { status: 201 });
}
