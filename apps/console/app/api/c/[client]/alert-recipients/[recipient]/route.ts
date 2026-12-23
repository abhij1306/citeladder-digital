import { alertRecipientChangeSchema } from "@citeladder/core";
import { changeAlertRecipient, removeAlertRecipient } from "@citeladder/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { recipientRequest } from "@/lib/alert-api";
import { problem, readJson } from "@/lib/api";
import { audit } from "@/lib/audit";
import { database } from "@/lib/db";

type Context = RouteContext<"/api/c/[client]/alert-recipients/[recipient]">;

export async function PATCH(request: Request, context: Context) {
  const scoped = await recipientRequest(await context.params);
  if (scoped.kind === "denied") return scoped.response;
  const body = await readJson(request, alertRecipientChangeSchema);
  if (body.kind === "denied") return body.response;
  const { user, client, recipientId } = scoped.scope;
  const changed = await changeAlertRecipient(database(), { clientId: client.id, id: recipientId }, body.data);
  if (!changed) return problem("not_found");
  await audit(database(), {
    actor: user.email,
    verb: "alert_recipient.change",
    target: `alert_recipient:${client.id}:${recipientId}`,
    payload: body.data,
  });
  return NextResponse.json(body.data);
}

export async function DELETE(request: Request, context: Context) {
  const scoped = await recipientRequest(await context.params);
  if (scoped.kind === "denied") return scoped.response;
  const body = await readJson(request, z.object({}));
  if (body.kind === "denied") return body.response;
  const { user, client, recipientId } = scoped.scope;
  if (!(await removeAlertRecipient(database(), { clientId: client.id, id: recipientId }))) return problem("not_found");
  await audit(database(), {
    actor: user.email,
    verb: "alert_recipient.remove",
    target: `alert_recipient:${client.id}:${recipientId}`,
    payload: {},
  });
  return NextResponse.json({ removed: true });
}
