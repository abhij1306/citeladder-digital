import { credentialProblems, directCredentialsSchema } from "@citeladder/core";
import { saveDirectSource } from "@citeladder/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { problem, readJson } from "@/lib/api";
import { database } from "@/lib/db";
import { secretStore } from "@/lib/secret-entry";
import { adminScope, testAndRead } from "@/lib/source-api";

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/sources">) {
  const scoped = await adminScope((await context.params).client);
  if (scoped.kind === "denied") return scoped.response;
  const body = await readJson(request, z.unknown());
  if (body.kind === "denied") return body.response;
  const credentials = directCredentialsSchema.safeParse(body.data);
  if (!credentials.success) return problem("invalid", credentialProblems(body.data));
  const store = secretStore(process.env);
  if (store.kind === "denied") return store.response;
  const clientId = scoped.client.id;
  const saved = await saveDirectSource(database(), {
    box: store.box,
    clientId,
    credentials: credentials.data,
    actor: scoped.actor,
  });
  if (saved.kind === "other_account") return problem("conflict", ["account"]);
  return NextResponse.json(await testAndRead(clientId, credentials.data.source), { status: 201 });
}
