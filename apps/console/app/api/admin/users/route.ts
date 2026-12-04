import { newUserSchema } from "@citeladder/core";
import { UserExistsError, createUser, listUsers } from "@citeladder/db";
import { NextResponse } from "next/server";
import { authorize, problem, readJson } from "@/lib/api";
import { database } from "@/lib/db";

export async function GET() {
  const auth = await authorize("admin");
  if (auth.kind === "denied") return auth.response;
  return NextResponse.json({ users: await listUsers(database()) });
}

export async function POST(request: Request) {
  const auth = await authorize("admin");
  if (auth.kind === "denied") return auth.response;
  const body = await readJson(request, newUserSchema);
  if (body.kind === "denied") return body.response;
  try {
    const id = await createUser(database(), { user: body.data, actor: auth.user.email });
    return NextResponse.json({ id }, { status: 201 });
  } catch (error) {
    if (error instanceof UserExistsError) return problem("conflict", ["email"]);
    throw error;
  }
}
