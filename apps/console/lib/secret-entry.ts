import { publicSealingKeySchema, secretSealer, type SecretSealer } from "@citeladder/db";
import { NextResponse } from "next/server";
import { problem } from "./api";

type Store =
  { readonly kind: "ready"; readonly box: SecretSealer } | { readonly kind: "denied"; readonly response: NextResponse };

export function secretStore(env: Readonly<Record<string, string | undefined>>): Store {
  const key = publicSealingKeySchema.safeParse(env["SECRETS_PUBLIC_KEY"]);
  return key.success
    ? { kind: "ready", box: secretSealer(key.data) }
    : {
        kind: "denied",
        response: refused(
          "Nothing was saved: SECRETS_PUBLIC_KEY is not set on the Console server. Run deploy/upgrade.sh, then try again. Accounts that are already connected keep working.",
        ),
      };
}

export function refused(message: string): NextResponse {
  const { status } = problem("unavailable");
  return NextResponse.json({ error: { code: "unavailable" }, refused: { message } }, { status });
}
