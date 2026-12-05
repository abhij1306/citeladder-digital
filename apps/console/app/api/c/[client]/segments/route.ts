import { clientSlugSchema, newSegmentSchema, SEGMENT_WRITE_JOB } from "@citeladder/core";
import { activeClientById } from "@citeladder/db";
import { NextResponse } from "next/server";
import { authorize, problem, readJson } from "@/lib/api";
import { database } from "@/lib/db";
import { queuedRunner, requestEngineWrite } from "@/lib/engine-writes";

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/segments">) {
  const auth = await authorize("marketer");
  if (auth.kind === "denied") return auth.response;
  const slug = clientSlugSchema.safeParse((await context.params).client);
  if (!slug.success) return problem("not_found");
  const db = database();
  const client = await activeClientById(db, slug.data);
  if (client === undefined) return problem("not_found");
  const body = await readJson(request, newSegmentSchema);
  if (body.kind === "denied") return body.response;
  const outcome = await requestEngineWrite(
    { db, run: queuedRunner(process.env) },
    {
      job: SEGMENT_WRITE_JOB,
      payload: {
        clientId: client.id,
        actor: auth.user.email,
        requestedAt: new Date().toISOString(),
        segment: body.data,
      },
    },
  );
  return NextResponse.json({ outcome });
}
