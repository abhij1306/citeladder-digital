import { addConnection } from "@citeladder/db";
import { NextResponse } from "next/server";
import { connectionQueue, queueConnectionCheck } from "@/lib/agent-queue";
import { authorize, problem, readJson } from "@/lib/api";
import { audit } from "@/lib/audit";
import { database } from "@/lib/db";
import { CONNECTION_INFO, connectionRequestSchema } from "@/lib/settings";
import { routeClient } from "@/lib/settings-api";

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/connections">) {
  const auth = await authorize("admin");
  if (auth.kind === "denied") return auth.response;
  const client = await routeClient((await context.params).client);
  if (client === undefined) return problem("not_found");
  const body = await readJson(request, connectionRequestSchema);
  if (body.kind === "denied") return body.response;
  const info = CONNECTION_INFO[body.data.kind];
  const added = await addConnection(database(), {
    clientId: client.id,
    kind: body.data.kind,
    externalRef: body.data.externalRef,
    method: info.method,
    scopes: info.scopes,
  });
  if (added === "exists") return problem("conflict", ["externalRef"]);
  await audit(database(), {
    actor: auth.user.email,
    verb: "connection.create",
    target: `connection:${client.id}:${body.data.kind}`,
    payload: { externalRef: body.data.externalRef },
  });
  const queue = connectionQueue(process.env);
  const check =
    queue === undefined ? "unavailable" : await queueConnectionCheck(queue, { clientId: client.id, at: new Date() });
  return NextResponse.json({ created: true, check }, { status: 201 });
}
