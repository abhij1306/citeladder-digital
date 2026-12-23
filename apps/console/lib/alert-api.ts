import type { UserRow } from "@citeladder/db";
import type { NextResponse } from "next/server";
import { z } from "zod";
import { authorize, problem, type Problem } from "./api";
import { routeClient } from "./settings-api";

type RecipientScope = {
  readonly user: UserRow;
  readonly client: { readonly id: string; readonly name: string };
  readonly recipientId: string;
};

type Scoped =
  | { readonly kind: "allowed"; readonly scope: RecipientScope }
  | { readonly kind: "denied"; readonly response: NextResponse<Problem> };

export async function recipientRequest(params: {
  readonly client: string;
  readonly recipient: string;
}): Promise<Scoped> {
  const auth = await authorize("admin");
  if (auth.kind === "denied") return auth;
  const recipientId = z.uuid().safeParse(params.recipient);
  const client = recipientId.success ? await routeClient(params.client) : undefined;
  if (client === undefined || !recipientId.success) return { kind: "denied", response: problem("not_found") };
  return { kind: "allowed", scope: { user: auth.user, client, recipientId: recipientId.data } };
}
