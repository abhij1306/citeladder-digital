import { activeClientById, skillRunDetail } from "@citeladder/db";
import { z } from "zod";
import { authorize, problem } from "@/lib/api";
import { database } from "@/lib/db";

export async function GET(_request: Request, context: RouteContext<"/api/skill-runs/[id]/markdown">) {
  const auth = await authorize("marketer");
  if (auth.kind === "denied") return auth.response;
  const id = z.uuid().safeParse((await context.params).id);
  if (!id.success) return problem("not_found");
  const db = database();
  const run = await skillRunDetail(db, id.data);
  if (run === null || run.reportMd === null) return problem("not_found");
  if ((await activeClientById(db, run.clientId)) === undefined) return problem("not_found");
  const name = `${run.skillKey}-${run.startedAt.toISOString().slice(0, 10)}.md`;
  return new Response(run.reportMd, {
    headers: {
      "content-type": "text/markdown; charset=utf-8",
      "content-disposition": `attachment; filename="${name}"`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
