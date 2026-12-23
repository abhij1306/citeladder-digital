import type { ConnectionKind } from "@citeladder/core";
import { DEFAULT_RETRY, fetchWithRetry } from "@citeladder/core/http";
import { DEFAULT_TIMEOUT_MS, EngineHttpError, parseBaseUrl, type HttpSettings } from "../kit/index.ts";
import { lwaTokenSchema } from "./schemas.ts";

export const AMAZON_LWA_TOKEN_URL = "https://api.amazon.com/auth/o2/token";

export type LwaCredentials = {
  readonly tokenUrl: string;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly refreshToken: string;
};

type LwaScope = { readonly engine: ConnectionKind; readonly settings: HttpSettings };

const TOKEN_EARLY_REFRESH_MS = 60_000;

export function secureUrl(name: string, value: string): string {
  const url = new URL(parseBaseUrl(name, value));
  const host = url.hostname;
  const local =
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "[::1]" ||
    host.endsWith(".test") ||
    host.endsWith(".localhost");
  if (url.protocol !== "https:" && !local) throw new Error(`${name} must use https`);
  return value;
}

async function exchangeToken(credentials: LwaCredentials, scope: LwaScope) {
  const { settings } = scope;
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: credentials.refreshToken,
    client_id: credentials.clientId,
    client_secret: credentials.clientSecret,
  });
  const timeoutMs = settings.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const response = await fetchWithRetry(
    (url, init) => settings.fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) }),
    {
      url: credentials.tokenUrl,
      init: {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded;charset=UTF-8", accept: "application/json" },
        body: body.toString(),
      },
    },
    settings.retry ?? DEFAULT_RETRY,
  );
  settings.logger.info("engine request", {
    engine: scope.engine,
    method: "POST",
    path: "lwa token",
    status: response.status,
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new EngineHttpError(response.status, { url: credentials.tokenUrl, body: "" });
  }
  const token = lwaTokenSchema.parse(await response.json());
  return { value: token.access_token, expiresAt: Date.now() + token.expires_in * 1_000 - TOKEN_EARLY_REFRESH_MS };
}

export function lwaAccessToken(credentials: LwaCredentials, scope: LwaScope): () => Promise<string> {
  type Token = { readonly value: string; readonly expiresAt: number };
  let token: Promise<Token> | null = null;
  let expiresAt = 0;
  const refresh = () => {
    expiresAt = 0;
    const next = exchangeToken(credentials, scope).then((fresh) => {
      expiresAt = fresh.expiresAt;
      return fresh;
    });
    next.catch(() => {
      if (token === next) token = null;
    });
    token = next;
    return next;
  };
  return async () => {
    const current = token !== null && (expiresAt === 0 || Date.now() < expiresAt) ? token : refresh();
    return (await current).value;
  };
}
