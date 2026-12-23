import { LIMITS } from "@citeladder/core";
import { importLeads, leadUploadSchema, type LeadImportResult } from "@citeladder/db";
import { NextResponse } from "next/server";
import { declaredBytes, problem, readJson } from "@/lib/api";
import { audit } from "@/lib/audit";
import { showsPage } from "@/lib/client-pages";
import { clientRequest } from "@/lib/insight-api";
import type { LeadResult } from "@/lib/lead-upload";

const MAX_BODY_BYTES = LIMITS.leadFileBytes * 2;

function resultOf(imported: LeadImportResult): LeadResult {
  switch (imported.kind) {
    case "imported":
      return imported;
    case "unknown_stages":
      return { ...imported, words: [...imported.words] };
    case "rejected":
      return { ...imported, rejections: [...imported.rejections] };
    default: {
      const unreachable: never = imported;
      return unreachable;
    }
  }
}

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/lead-imports">) {
  const scoped = await clientRequest((await context.params).client);
  if (scoped.kind === "denied") return scoped.response;
  const { db, client, user } = scoped.scope;
  if (!showsPage(client.businessModel, "leads")) return problem("not_found");
  const bytes = declaredBytes(request);
  if (bytes === null || bytes > MAX_BODY_BYTES) return problem("invalid", ["csv"]);
  const body = await readJson(request, leadUploadSchema);
  if (body.kind === "denied") return body.response;
  const result = resultOf(
    await importLeads(db, { ...body.data, clientId: client.id, uploadedBy: user.email, now: new Date() }),
  );
  if (result.kind !== "unknown_stages") {
    const { kind, rowsRead } = result;
    await audit(db, {
      actor: user.email,
      verb: "lead_imports.upload",
      target: `client:${client.id}`,
      payload: result.kind === "imported" ? result : { kind, rowsRead, rowsRejected: result.rowsRejected },
    });
  }
  return NextResponse.json({ result });
}
