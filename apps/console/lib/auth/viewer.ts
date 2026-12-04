import { userEmailSchema } from "@citeladder/core";
import { activeUserByEmail, type UserRow } from "@citeladder/db";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { database } from "../db";
import { accessKeys, verifyAccessJwt } from "./access";
import { ACCESS_JWT_HEADER, DEV_USER_COOKIE, authConfigFromEnv, type AuthConfig } from "./config";

export type SignedIn = { readonly kind: "signed_in"; readonly user: UserRow; readonly mode: AuthConfig["mode"] };
export type Viewer = SignedIn | { readonly kind: "signed_out" } | { readonly kind: "refused" };

async function identityEmail(config: AuthConfig): Promise<string | undefined> {
  switch (config.mode) {
    case "dev": {
      const parsed = userEmailSchema.safeParse((await cookies()).get(DEV_USER_COOKIE)?.value);
      return parsed.success ? parsed.data : undefined;
    }
    case "access": {
      const token = (await headers()).get(ACCESS_JWT_HEADER);
      if (token === null) return undefined;
      return verifyAccessJwt(token, { config, keys: accessKeys(config.issuer) });
    }
    default: {
      const unreachable: never = config;
      return unreachable;
    }
  }
}

export const currentViewer = cache(async (): Promise<Viewer> => {
  const config = authConfigFromEnv();
  const email = await identityEmail(config);
  if (email === undefined) return config.mode === "dev" ? { kind: "signed_out" } : { kind: "refused" };
  const user = await activeUserByEmail(database(), email);
  return user === undefined ? { kind: "refused" } : { kind: "signed_in", user, mode: config.mode };
});

export async function requireUser(): Promise<SignedIn> {
  const viewer = await currentViewer();
  if (viewer.kind === "signed_out") redirect("/login");
  if (viewer.kind === "refused") redirect("/forbidden");
  return viewer;
}

export async function requireAdmin(): Promise<SignedIn> {
  const viewer = await requireUser();
  if (viewer.user.role !== "admin") redirect("/forbidden");
  return viewer;
}
