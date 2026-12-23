import { newAlertRecipientSchema } from "@citeladder/core";
import { addAlertRecipient } from "@citeladder/db";
import { NextResponse } from "next/server";
import { authorize, problem, readJson } from "@/lib/api";
import { audit } from "@/lib/audit";
import { database } from "@/lib/db";
import { routeClient } from "@/lib/settings-api";

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/alert-recipients">) {
  const auth = await authorize("admin");
  if (auth.kind === "denied") return auth.response;
  const client = await routeClient((await context.params).client);
  if (client === undefined) return problem("not_found");
  const body = await readJson(request, newAlertRecipientSchema);
  if (body.kind === "denied") return body.response;
  const added = await addAlertRecipient(database(), client.id, body.data);
  switch (added.kind) {
    case "exists":
      return problem("conflict", ["address"]);
    case "full":
      return problem("conflict", ["recipients"]);
    case "created":
      await audit(database(), {
        actor: auth.user.email,
        verb: "alert_recipient.create",
        target: `alert_recipient:${client.id}:${added.id}`,
        payload: { channel: body.data.channel, alerts: body.data.alerts, dailySummary: body.data.dailySummary },
      });
      return NextResponse.json({ id: added.id }, { status: 201 });
    default: {
      const unreachable: never = added;
      return unreachable;
    }
  }
}
