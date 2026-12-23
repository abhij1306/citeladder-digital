import type { Logger } from "@citeladder/core";
import { fetchWithRetry, type Fetch, type RetryPolicy } from "@citeladder/core/http";
import { LIMITS } from "@citeladder/core";

export class SourceAccessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceAccessError";
  }
}

export class SourceBusyError extends Error {
  readonly retryAfterMs: number;

  constructor(message: string, retryAfterMs: number) {
    super(message);
    this.name = "SourceBusyError";
    this.retryAfterMs = retryAfterMs;
  }
}

export class SourceTooLargeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceTooLargeError";
  }
}

export class SourceMissingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceMissingError";
  }
}

export type SourceHttp = {
  readonly fetch: Fetch;
  readonly retry: RetryPolicy;
  readonly logger: Logger;
  readonly timeoutMs: number;
};

export type SourceCall = {
  readonly platform: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly secrets: readonly string[];
};

export type SourceAnswer = { readonly status: number; readonly headers: Headers; readonly json: unknown };

const BUSY_MS = 5 * 60_000;
const HIDDEN = "[hidden]";
const MIN_SECRET_CHARS = 6;

export function hideSecrets(text: string, secrets: readonly string[]): string {
  const hidden = secrets
    .filter((secret) => secret.length >= MIN_SECRET_CHARS)
    .reduce((kept, secret) => kept.replaceAll(secret, HIDDEN), text);
  return hidden.length <= LIMITS.errorChars ? hidden : `${hidden.slice(0, LIMITS.errorChars - 1)}…`;
}

async function send(http: SourceHttp, call: SourceCall): Promise<Response> {
  const init: RequestInit = {
    method: call.body === undefined ? "GET" : "POST",
    headers: { accept: "application/json", ...call.headers },
    redirect: "error",
    ...(call.body === undefined ? {} : { body: call.body }),
  };
  const timed: Fetch = (url, options) => http.fetch(url, { ...options, signal: AbortSignal.timeout(http.timeoutMs) });
  try {
    return await fetchWithRetry(timed, { url: call.url, init }, http.retry);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    // eslint-disable-next-line preserve-caught-error -- the cause can hold the address or credentials of the call
    throw new Error(`${call.platform} did not answer: ${hideSecrets(reason, call.secrets)}`);
  }
}

export async function callSource(http: SourceHttp, call: SourceCall): Promise<SourceAnswer> {
  const started = Date.now();
  const response = await send(http, call);
  const { pathname } = new URL(call.url);
  http.logger.info("source request", {
    platform: call.platform,
    path: pathname,
    status: response.status,
    ms: Date.now() - started,
  });
  const json: unknown = await response.json().catch(() => null);
  if (response.status === 429) {
    const seconds = Number(response.headers.get("retry-after") ?? "");
    const wait = Number.isFinite(seconds) && seconds > 0 ? seconds * 1_000 : BUSY_MS;
    throw new SourceBusyError(`${call.platform} is limiting requests`, wait);
  }
  if (response.status >= 500 && json === null) throw new Error(`${call.platform} answered ${response.status}`);
  return { status: response.status, headers: response.headers, json };
}
