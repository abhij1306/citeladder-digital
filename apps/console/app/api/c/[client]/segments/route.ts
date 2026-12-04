import { clientSlugSchema, createLogger } from "@citeladder/core";
import { activeClientById, schema } from "@citeladder/db";
import { NextResponse } from "next/server";
import { authorize, problem, readJson } from "@/lib/api";
import { database } from "@/lib/db";
import { writeSegment } from "@/lib/segment-writes";
import { newSegmentSchema } from "@/lib/segment-writes-schema";

const logger = createLogger("console:segment-writes");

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
  const outcome = await writeSegment(
    { env: process.env, fetch, logger, db },
    { clientId: client.id, segment: body.data },
  );
  await db.insert(schema.auditLog).values({
    actor: auth.user.email,
    verb: "segment.create",
    target: `segment:${client.id}:${body.data.name}`,
    payload: { outcome: outcome.kind, who: body.data.who },
  });
  return NextResponse.json({ outcome });
}
