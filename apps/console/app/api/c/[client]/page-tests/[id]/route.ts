import { localDate, pageTestUpdateSchema } from "@citeladder/core";
import { updatePageTest } from "@citeladder/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { problem, readJson } from "@/lib/api";
import { audit } from "@/lib/audit";
import { clientRequest } from "@/lib/insight-api";

export async function PATCH(request: Request, context: RouteContext<"/api/c/[client]/page-tests/[id]">) {
  const params = await context.params;
  const scoped = await clientRequest(params.client);
  if (scoped.kind === "denied") return scoped.response;
  const testId = z.uuid().safeParse(params.id);
  if (!testId.success) return problem("not_found");
  const body = await readJson(request, pageTestUpdateSchema);
  if (body.kind === "denied") return body.response;
  const { db, client, user } = scoped.scope;
  const changed = await updatePageTest(db, {
    clientId: client.id,
    testId: testId.data,
    userId: user.id,
    today: localDate(new Date(), client.timeZone),
    update: body.data,
  });
  if (!changed) return problem("conflict");
  await audit(db, {
    actor: user.email,
    verb: `page_test.${body.data.kind}`,
    target: `page_test:${testId.data}`,
    payload: { clientId: client.id, ...body.data },
  });
  return NextResponse.json({ id: testId.data });
}
