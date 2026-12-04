import { userChangeSchema } from "@citeladder/core";
import { LastAdminError, UnknownUserError, updateUser } from "@citeladder/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { authorize, problem, readJson } from "@/lib/api";
import { database } from "@/lib/db";

export async function PATCH(request: Request, context: RouteContext<"/api/admin/users/[id]">) {
  const auth = await authorize("admin");
  if (auth.kind === "denied") return auth.response;
  const id = z
    .uuid()
    .transform((value) => value.toLowerCase())
    .safeParse((await context.params).id);
  if (!id.success) return problem("not_found");
  if (id.data === auth.user.id) return problem("forbidden");
  const body = await readJson(request, userChangeSchema);
  if (body.kind === "denied") return body.response;
  try {
    await updateUser(database(), { id: id.data, change: body.data, actor: auth.user.email });
  } catch (error) {
    if (error instanceof UnknownUserError) return problem("not_found");
    if (error instanceof LastAdminError) return problem("conflict");
    throw error;
  }
  return NextResponse.json({ id: id.data });
}
