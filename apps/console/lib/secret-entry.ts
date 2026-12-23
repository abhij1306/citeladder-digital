import { secretBox, type SecretBox } from "@citeladder/db";
import { NextResponse } from "next/server";
import { problem } from "./api";

type Box =
  { readonly kind: "ready"; readonly box: SecretBox } | { readonly kind: "denied"; readonly response: NextResponse };

export function secretStore(env: NodeJS.ProcessEnv): Box {
  const key = env["APP_ENCRYPTION_KEY"]?.trim() ?? "";
  return key === ""
    ? {
        kind: "denied",
        response: refused("Credentials cannot be saved: APP_ENCRYPTION_KEY is not set on the Console server."),
      }
    : { kind: "ready", box: secretBox(key) };
}

export function refused(message: string): NextResponse {
  const { status } = problem("unavailable");
  return NextResponse.json({ error: { code: "unavailable" }, refused: { message } }, { status });
}
