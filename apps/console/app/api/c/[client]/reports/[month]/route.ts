import { localDate, monthSchema, reportChangeSchema, type ReportChange } from "@citeladder/core";
import { changeClientReport, clientReport, type ReportEdit } from "@citeladder/db";
import { NextResponse } from "next/server";
import { problem, readJson } from "@/lib/api";
import { clientRequest, type ClientScope } from "@/lib/insight-api";
import { refreshedReport } from "@/lib/reports";

async function editOf(change: ReportChange, scope: ClientScope, month: string): Promise<ReportEdit | null> {
  if (change.kind !== "refresh") return change;
  const { db, client } = scope;
  const report = await clientReport(db, { clientId: client.id, month });
  if (report === null) return null;
  const today = localDate(new Date(), client.timeZone);
  const { id: clientId, timeZone, businessModel } = client;
  return refreshedReport(db, { clientId, timeZone, businessModel, today, month }, report);
}

export async function PATCH(request: Request, context: RouteContext<"/api/c/[client]/reports/[month]">) {
  const params = await context.params;
  const scoped = await clientRequest(params.client);
  if (scoped.kind === "denied") return scoped.response;
  const month = monthSchema.safeParse(params.month);
  if (!month.success) return problem("not_found");
  const body = await readJson(request, reportChangeSchema);
  if (body.kind === "denied") return body.response;
  const { db, client, user } = scoped.scope;
  const edit = await editOf(body.data, scoped.scope, month.data);
  if (edit === null) return problem("not_found");
  const outcome = await changeClientReport(db, { clientId: client.id, month: month.data, actor: user, edit });
  if (outcome === "unknown") return problem("not_found");
  if (outcome === "changed") return problem("conflict");
  return NextResponse.json({ summaryKept: edit.kind === "refresh" && edit.summary === edit.seenSummary });
}
