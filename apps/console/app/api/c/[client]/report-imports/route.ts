import { LIMITS } from "@citeladder/core";
import { importReport, reportUploadSchema } from "@citeladder/db";
import { NextResponse } from "next/server";
import { problem, readJson } from "@/lib/api";
import { audit } from "@/lib/audit";
import { clientRequest } from "@/lib/insight-api";
import type { ReportResult } from "@/lib/report-upload";

const MAX_BODY_BYTES = LIMITS.reportFileBytes * 2;

function declaredBytes(request: Request): number | null {
  const length = Number(request.headers.get("content-length") ?? Number.NaN);
  return Number.isSafeInteger(length) && length >= 0 ? length : null;
}

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/report-imports">) {
  const scoped = await clientRequest((await context.params).client);
  if (scoped.kind === "denied") return scoped.response;
  const bytes = declaredBytes(request);
  if (bytes === null || bytes > MAX_BODY_BYTES) return problem("invalid", ["csv"]);
  const body = await readJson(request, reportUploadSchema);
  if (body.kind === "denied") return body.response;
  const { db, client, user } = scoped.scope;
  const imported = await importReport(db, { ...body.data, clientId: client.id, uploadedBy: user.email });
  const result: ReportResult =
    imported.kind === "imported"
      ? { kind: "imported", rowsRead: imported.rowsRead, replaced: imported.replaced }
      : {
          kind: "rejected",
          rowsRead: imported.rowsRead,
          rowsRejected: imported.rowsRejected,
          rejections: [...imported.rejections],
        };
  await audit(db, {
    actor: user.email,
    verb: "report_imports.upload",
    target: `client:${client.id}`,
    payload: { channel: body.data.channel, reportType: body.data.reportType, importId: imported.importId },
  });
  return NextResponse.json({ result });
}
