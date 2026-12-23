import { creatorContactSchema } from "@citeladder/core";
import { secretBox, type Saved, type SecretBox } from "@citeladder/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { actorOf } from "./ad-draft-api";
import { problem, readJson, type Problem } from "./api";
import { clientRequest, type ClientScope } from "./insight-api";

export const contactRequestSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("set"), contact: creatorContactSchema }).strict(),
  z.object({ kind: z.literal("erase") }).strict(),
  z.object({ kind: z.literal("reveal") }).strict(),
]);

export function creatorContactBox(env: Readonly<Record<string, string | undefined>>): SecretBox | null {
  const key = env["CREATOR_CONTACT_KEY"]?.trim() ?? "";
  return key === "" ? null : secretBox(key);
}

export function savedResponse(
  saved: Saved,
  on: { readonly duplicate?: string; readonly missing?: "not_found" | "conflict" } = {},
): NextResponse<Problem | { readonly id: string }> {
  switch (saved.kind) {
    case "saved":
      return NextResponse.json({ id: saved.id }, { status: 201 });
    case "duplicate":
      return problem("conflict", on.duplicate === undefined ? undefined : [on.duplicate]);
    case "not_found":
      return problem(on.missing ?? "not_found");
    case "full":
      return NextResponse.json(
        {
          error: { code: "conflict" as const },
          refused: {
            message: `This client already has ${saved.limit.toLocaleString("en-IN")} of these, which is the limit.`,
          },
        },
        { status: 409 },
      );
    default: {
      const unreachable: never = saved;
      return unreachable;
    }
  }
}

type Target = { readonly client: string; readonly id: string };
type WriteScope = {
  readonly db: ClientScope["db"];
  readonly user: ClientScope["user"];
  readonly scope: { readonly clientId: string; readonly actor: ReturnType<typeof actorOf> };
};

type Scoped =
  | { readonly kind: "allowed"; readonly id: string; readonly write: WriteScope }
  | { readonly kind: "denied"; readonly response: NextResponse<Problem> };

export async function creatorRequest(params: Target): Promise<Scoped> {
  const scoped = await clientRequest(params.client);
  if (scoped.kind === "denied") return scoped;
  const id = z.uuid().safeParse(params.id);
  if (!id.success) return { kind: "denied", response: problem("not_found") };
  return { kind: "allowed", id: id.data, write: writeScope(scoped.scope) };
}

export function writeScope(scope: ClientScope): WriteScope {
  return { db: scope.db, user: scope.user, scope: { clientId: scope.client.id, actor: actorOf(scope) } };
}

export async function creatorWrite<S extends z.ZodType>(
  request: Request,
  input: { readonly params: Target; readonly schema: S },
  save: (write: WriteScope, id: string, body: z.output<S>) => Promise<Response>,
): Promise<Response> {
  const scoped = await creatorRequest(input.params);
  if (scoped.kind === "denied") return scoped.response;
  const body = await readJson(request, input.schema);
  return body.kind === "denied" ? body.response : save(scoped.write, scoped.id, body.data);
}
