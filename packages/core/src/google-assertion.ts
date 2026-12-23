import { createSign } from "node:crypto";

export const GOOGLE_ADS_SCOPE = "https://www.googleapis.com/auth/adwords";
const GOOGLE_AUDIENCE = "https://oauth2.googleapis.com/token";
const ASSERTION_SECONDS = 3_600;

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

export type GoogleServiceLogin = { readonly email: string; readonly privateKey: string; readonly scope: string };

export function serviceAccountGrant(login: GoogleServiceLogin, now: Date): Record<"grant_type" | "assertion", string> {
  const issued = Math.floor(now.getTime() / 1_000);
  const unsigned = [
    encode({ alg: "RS256", typ: "JWT" }),
    encode({
      iss: login.email,
      scope: login.scope,
      aud: GOOGLE_AUDIENCE,
      iat: issued,
      exp: issued + ASSERTION_SECONDS,
    }),
  ].join(".");
  return {
    grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
    assertion: `${unsigned}.${createSign("RSA-SHA256").update(unsigned).sign(login.privateKey, "base64url")}`,
  };
}
