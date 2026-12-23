import { localDate, newReportSchema } from "@citeladder/core";
import { createClientReport } from "@citeladder/db";
import { NextResponse } from "next/server";
import { problem, readJson } from "@/lib/api";
import { clientRequest } from "@/lib/insight-api";
import { draftSummary, reportMonths, takeSnapshot } from "@/lib/reports";

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/reports">) {
  const scoped = await clientRequest((await context.params).client);
  if (scoped.kind === "denied") return scoped.response;
  const body = await readJson(request, newReportSchema);
  if (body.kind === "denied") return body.response;
  const { db, client, user } = scoped.scope;
  const { month } = body.data;
  const today = localDate(new Date(), client.timeZone);
  if (!reportMonths(today).includes(month)) return problem("invalid", ["month"]);
  const { id: clientId, timeZone, businessModel } = client;
  const snapshot = await takeSnapshot(db, { clientId, timeZone, businessModel, today, month });
  const summary = draftSummary(month, snapshot);
  const outcome = await createClientReport(db, { clientId, month, actor: user, summary, snapshot });
  return outcome === "exists" ? problem("conflict", ["month"]) : NextResponse.json({ month }, { status: 201 });
}
