import { clientSlugSchema, FLOW_WRITE_JOB, flowChangeSchema, LIMITS } from "@citeladder/core";
import { activeClientById, flowByRef } from "@citeladder/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { authorize, problem, readJson } from "@/lib/api";
import { database } from "@/lib/db";
import { queuedRunner, requestEngineWrite } from "@/lib/engine-writes";

const refSchema = z
  .string()
  .min(1)
  .refine((value) => Buffer.byteLength(value) <= LIMITS.externalIdBytes);

export async function PATCH(request: Request, context: RouteContext<"/api/c/[client]/flows/[ref]">) {
  const auth = await authorize("marketer");
  if (auth.kind === "denied") return auth.response;
  const params = await context.params;
  const slug = clientSlugSchema.safeParse(params.client);
  const ref = refSchema.safeParse(params.ref);
  if (!slug.success || !ref.success) return problem("not_found");
  const db = database();
  const client = await activeClientById(db, slug.data);
  const flow = client === undefined ? undefined : await flowByRef(db, { clientId: client.id, flowRef: ref.data });
  if (client === undefined || flow === undefined) return problem("not_found");
  const body = await readJson(request, flowChangeSchema);
  if (body.kind === "denied") return body.response;
  const outcome = await requestEngineWrite(
    { db, run: queuedRunner(process.env) },
    {
      job: FLOW_WRITE_JOB,
      payload: {
        clientId: client.id,
        actor: auth.user.email,
        requestedAt: new Date().toISOString(),
        flowRef: flow.flowRef,
        change: body.data,
      },
    },
  );
  return NextResponse.json({ outcome });
}
