import { newClientSchema } from "@citeladder/core";
import { ClientExistsError, createClient, listClients } from "@citeladder/db";
import { NextResponse } from "next/server";
import { authorize, problem, readJson } from "@/lib/api";
import { database } from "@/lib/db";

export async function GET() {
  const auth = await authorize("admin");
  if (auth.kind === "denied") return auth.response;
  return NextResponse.json({ clients: await listClients(database()) });
}

export async function POST(request: Request) {
  const auth = await authorize("admin");
  if (auth.kind === "denied") return auth.response;
  const body = await readJson(request, newClientSchema);
  if (body.kind === "denied") return body.response;
  try {
    await createClient(database(), { client: body.data, actor: auth.user.email });
  } catch (error) {
    if (error instanceof ClientExistsError) return problem("conflict", ["slug"]);
    throw error;
  }
  return NextResponse.json({ id: body.data.slug }, { status: 201 });
}
