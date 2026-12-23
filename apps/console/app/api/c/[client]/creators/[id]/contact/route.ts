import { creatorContactSchema } from "@citeladder/core";
import { revealCreatorContact, setCreatorContact } from "@citeladder/db";
import { NextResponse } from "next/server";
import { problem } from "@/lib/api";
import { contactRequestSchema, creatorContactBox, creatorWrite, savedResponse } from "@/lib/creator-api";

const NO_STORE = { headers: { "cache-control": "private, no-store" } } as const;

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/creators/[id]/contact">) {
  return creatorWrite(
    request,
    { params: await context.params, schema: contactRequestSchema },
    async ({ db, scope, user }, creatorId, body) => {
      const box = creatorContactBox(process.env);
      if (box === null) return problem("unavailable");
      if (body.kind !== "reveal") {
        const contact = body.kind === "set" ? JSON.stringify(body.contact) : null;
        return savedResponse(await setCreatorContact(db, { ...scope, creatorId, box, contact }));
      }
      if (user.role !== "admin") return problem("forbidden");
      const sealed = await revealCreatorContact(db, { ...scope, creatorId, box });
      return sealed === null
        ? problem("not_found")
        : NextResponse.json({ contact: creatorContactSchema.parse(JSON.parse(sealed)) }, NO_STORE);
    },
  );
}
