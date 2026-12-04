import { adDraftById } from "@citeladder/db";
import { z } from "zod";
import { problem } from "@/lib/api";
import { rsaExport } from "@/lib/ad-drafts";
import { clientRequest } from "@/lib/insight-api";

export async function GET(_request: Request, context: RouteContext<"/api/c/[client]/ad-drafts/[id]/rsa">) {
  const params = await context.params;
  const scoped = await clientRequest(params.client);
  if (scoped.kind === "denied") return scoped.response;
  const id = z.uuid().safeParse(params.id);
  const draft = id.success
    ? await adDraftById(scoped.scope.db, { clientId: scoped.scope.client.id, draftId: id.data })
    : null;
  if (draft === null) return problem("not_found");
  const csv = rsaExport(draft);
  if (csv?.kind !== "ok") return problem("conflict");
  return new Response(csv.csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="rsa-${draft.id.slice(0, 8)}.csv"`,
      "cache-control": "private, no-store",
    },
  });
}
