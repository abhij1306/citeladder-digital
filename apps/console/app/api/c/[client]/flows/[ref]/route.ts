import { clientSlugSchema, createLogger, LIMITS } from "@citeladder/core";
import { activeClientById, flowByRef, schema } from "@citeladder/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { authorize, problem, readJson } from "@/lib/api";
import { database } from "@/lib/db";
import { flowChangeSchema } from "@/lib/flow-params";
import { writeFlow } from "@/lib/flow-writes";

const logger = createLogger("console:flow-writes");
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
  const outcome = await writeFlow(
    { env: process.env, fetch, logger, db, now: () => new Date() },
    { client: { id: client.id, timeZone: client.timezone }, flow, change: body.data },
  );
  await db.insert(schema.auditLog).values({
    actor: auth.user.email,
    verb: `flow.${body.data.kind}`,
    target: `flow:${client.id}:${flow.flowRef}`,
    payload: {
      outcome: outcome.kind,
      change: body.data.kind === "active" ? { active: body.data.active } : body.data.params,
    },
  });
  return NextResponse.json({ outcome });
}
