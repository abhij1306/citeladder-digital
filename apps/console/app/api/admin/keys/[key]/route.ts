import { newServiceKeySchema, SERVICE_KEY_SECRET, SERVICE_KEYS } from "@citeladder/core";
import { deleteSecret, putSecret } from "@citeladder/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { authorize, problem, readJson } from "@/lib/api";
import { database } from "@/lib/db";
import { secretStore } from "@/lib/secret-entry";

type Context = RouteContext<"/api/admin/keys/[key]">;

const keySchema = z.enum(SERVICE_KEYS);
const removalSchema = z.strictObject({ stored: z.literal(false) });

export async function POST(request: Request, context: Context) {
  const auth = await authorize("admin");
  if (auth.kind === "denied") return auth.response;
  const service = keySchema.safeParse((await context.params).key);
  if (!service.success) return problem("not_found");
  const body = await readJson(request, newServiceKeySchema);
  if (body.kind === "denied") return body.response;
  const store = secretStore(process.env);
  if (store.kind === "denied") return store.response;
  await putSecret(database(), {
    box: store.box,
    name: SERVICE_KEY_SECRET[service.data],
    value: body.data.key,
    actor: auth.user.email,
    overwrite: "any",
  });
  return NextResponse.json({ stored: true });
}

export async function PATCH(request: Request, context: Context) {
  const auth = await authorize("admin");
  if (auth.kind === "denied") return auth.response;
  const service = keySchema.safeParse((await context.params).key);
  if (!service.success) return problem("not_found");
  const body = await readJson(request, removalSchema);
  if (body.kind === "denied") return body.response;
  const removed = await deleteSecret(database(), {
    name: SERVICE_KEY_SECRET[service.data],
    actor: auth.user.email,
  });
  return removed ? NextResponse.json({ stored: false }) : problem("not_found");
}
