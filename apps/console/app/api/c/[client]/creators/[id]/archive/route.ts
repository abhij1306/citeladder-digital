import { archiveCreator } from "@citeladder/db";
import { z } from "zod";
import { creatorWrite, savedResponse } from "@/lib/creator-api";

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/creators/[id]/archive">) {
  return creatorWrite(
    request,
    { params: await context.params, schema: z.object({}).strict() },
    async ({ db, scope }, creatorId) => savedResponse(await archiveCreator(db, { ...scope, creatorId })),
  );
}
