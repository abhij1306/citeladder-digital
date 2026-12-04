import { userEmailSchema } from "@citeladder/core";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { z } from "zod";
import type { AccessConfig } from "./config";

const accessClaimsSchema = z.object({ email: userEmailSchema });

const keySets = new Map<string, JWTVerifyGetKey>();

export function accessKeys(issuer: string): JWTVerifyGetKey {
  const known = keySets.get(issuer);
  if (known !== undefined) return known;
  const keys = createRemoteJWKSet(new URL("/cdn-cgi/access/certs", issuer));
  keySets.set(issuer, keys);
  return keys;
}

export async function verifyAccessJwt(
  token: string,
  context: { config: AccessConfig; keys: JWTVerifyGetKey },
): Promise<string | undefined> {
  try {
    const { payload } = await jwtVerify(token, context.keys, {
      issuer: context.config.issuer,
      audience: context.config.audience,
      algorithms: ["RS256"],
    });
    const claims = accessClaimsSchema.safeParse(payload);
    return claims.success ? claims.data.email : undefined;
  } catch {
    return undefined;
  }
}
