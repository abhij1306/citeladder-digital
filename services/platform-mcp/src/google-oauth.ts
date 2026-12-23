import { createHash } from "node:crypto";
import { DEFAULT_TIMEOUT_MS, EngineHttpError, type HttpSettings } from "@citeladder/adapters/kit";
import { serviceAccountGrant, type GoogleServiceLogin } from "@citeladder/core/google-assertion";
import { z } from "zod";

export const DEFAULT_GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const EARLY_REFRESH_MS = 60_000;

type RefreshGrant = {
  readonly kind: "refresh_token";
  readonly tokenUrl: string;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly refreshToken: string;
};
type ServiceGrant = {
  readonly kind: "service_account";
  readonly tokenUrl: string;
  readonly service: GoogleServiceLogin;
};
export type GoogleGrant = RefreshGrant | ServiceGrant;

export type GoogleTokens = { readonly accessToken: (grant: GoogleGrant, http: HttpSettings) => Promise<string> };

const tokenResponse = z.object({ access_token: z.string().min(1), expires_in: z.number().positive() });

function grantKey(grant: GoogleGrant): string {
  const login =
    grant.kind === "service_account"
      ? [grant.service.email, grant.service.scope, grant.service.privateKey]
      : [grant.clientId, grant.refreshToken];
  return createHash("sha256")
    .update([grant.tokenUrl, ...login].join("\n"))
    .digest("hex");
}

function grantBody(grant: GoogleGrant, now: Date): Record<string, string> {
  if (grant.kind === "service_account") return serviceAccountGrant(grant.service, now);
  return {
    grant_type: "refresh_token",
    client_id: grant.clientId,
    client_secret: grant.clientSecret,
    refresh_token: grant.refreshToken,
  };
}

export function googleTokens(now: () => number = Date.now): GoogleTokens {
  const cache = new Map<string, { readonly token: string; readonly expiresAt: number }>();
  const inFlight = new Map<string, Promise<string>>();
  const refresh = async (grant: GoogleGrant, http: HttpSettings): Promise<string> => {
    const response = await http.fetch(grant.tokenUrl, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams(grantBody(grant, new Date(now()))).toString(),
      signal: AbortSignal.timeout(http.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new EngineHttpError(response.status, { url: grant.tokenUrl, body: "token refresh refused" });
    }
    const body = tokenResponse.parse(await response.json());
    cache.set(grantKey(grant), { token: body.access_token, expiresAt: now() + body.expires_in * 1000 });
    return body.access_token;
  };
  return {
    accessToken: (grant, http) => {
      const key = grantKey(grant);
      const cached = cache.get(key);
      if (cached !== undefined && cached.expiresAt - EARLY_REFRESH_MS > now()) return Promise.resolve(cached.token);
      const pending = inFlight.get(key) ?? refresh(grant, http).finally(() => inFlight.delete(key));
      inFlight.set(key, pending);
      return pending;
    },
  };
}
