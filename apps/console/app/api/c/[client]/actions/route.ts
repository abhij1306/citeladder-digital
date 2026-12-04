import { clientSlugSchema } from "@citeladder/core";
import { actionBoard, activeClientById } from "@citeladder/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { boardView, TAB_KEYS } from "@/lib/actions";
import { authorize, problem } from "@/lib/api";
import { database } from "@/lib/db";

const querySchema = z.object({ status: z.enum(TAB_KEYS).default("review") });

export async function GET(request: Request, context: RouteContext<"/api/c/[client]/actions">) {
  const auth = await authorize("marketer");
  if (auth.kind === "denied") return auth.response;
  const slug = clientSlugSchema.safeParse((await context.params).client);
  if (!slug.success) return problem("not_found");
  const query = querySchema.safeParse({ status: new URL(request.url).searchParams.get("status") ?? undefined });
  if (!query.success) return problem("invalid", ["status"]);
  const db = database();
  const client = await activeClientById(db, slug.data);
  if (client === undefined) return problem("not_found");
  const view = boardView(await actionBoard(db, { clientId: client.id, now: new Date() }), client.timezone);
  return NextResponse.json({
    counts: Object.fromEntries(view.tabs.map((tab) => [tab.key, tab.rows.length])),
    kpis: view.kpis,
    rows: view.tabs.find((tab) => tab.key === query.data.status)?.rows ?? [],
  });
}
