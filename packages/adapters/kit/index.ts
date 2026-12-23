import { LIMITS, type ConnectionKind, type Logger } from "@citeladder/core";
import {
  DEFAULT_RETRY,
  fetchWithRetry,
  HttpError,
  trimSlashes,
  type Fetch,
  type RetryPolicy,
} from "@citeladder/core/http";
import { z } from "zod";

export { HttpError, type Fetch, type RetryPolicy };

export class EngineHttpError extends HttpError {
  readonly body: string;

  constructor(status: number, input: { readonly url: string; readonly body: string }) {
    super(status, input.url);
    this.name = "EngineHttpError";
    this.body = input.body;
  }
}

export type HealthResult =
  { readonly kind: "ok"; readonly detail: string } | { readonly kind: "down"; readonly reason: string };

export type WriteResult =
  | { readonly kind: "applied"; readonly ref: string }
  | { readonly kind: "unchanged"; readonly ref: string }
  | { readonly kind: "drifted"; readonly note: string }
  | { readonly kind: "refused"; readonly note: string };

export type Adapter<Cfg, Rec> = {
  readonly kind: ConnectionKind;
  readonly health: (cfg: Cfg) => Promise<HealthResult>;
  readonly pull: (cfg: Cfg, since: Date) => AsyncIterable<Rec>;
};

export type EngineHttp = {
  readonly engine: ConnectionKind;
  readonly baseUrl: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly fetch: Fetch;
  readonly retry: RetryPolicy;
  readonly logger: Logger;
  readonly timeoutMs: number;
};

export type HttpSettings = Pick<EngineHttp, "fetch" | "logger"> & Partial<Pick<EngineHttp, "retry" | "timeoutMs">>;

export const DEFAULT_TIMEOUT_MS = 30_000;

export type EngineRequest<T> = {
  readonly method: "GET" | "POST" | "PUT" | "PATCH";
  readonly path: string;
  readonly query?: readonly (readonly [string, string])[];
  readonly body?: unknown;
  readonly form?: FormData;
  readonly timeoutMs?: number;
  readonly idempotencyKey?: string;
  readonly once?: true;
  readonly mediaType?: string;
  readonly schema: z.ZodType<T>;
};

export function engineHttp(
  target: Pick<EngineHttp, "engine" | "baseUrl" | "headers">,
  settings: HttpSettings,
): EngineHttp {
  return {
    ...target,
    baseUrl: trimSlashes(target.baseUrl),
    fetch: settings.fetch,
    logger: settings.logger,
    retry: settings.retry ?? DEFAULT_RETRY,
    timeoutMs: settings.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  };
}

function requestHeaders(http: EngineHttp, request: EngineRequest<unknown>): Record<string, string> {
  const mediaType = request.mediaType ?? "application/json";
  return {
    accept: mediaType,
    ...http.headers,
    ...(request.body === undefined ? {} : { "content-type": mediaType }),
    ...(request.idempotencyKey === undefined ? {} : { "idempotency-key": request.idempotencyKey }),
  };
}

async function boundedText(response: Response, maxBytes: number): Promise<string> {
  const reader = response.body?.getReader();
  if (reader === undefined) return "";
  const chunks: Uint8Array[] = [];
  const readUpTo = async (size: number): Promise<number> => {
    if (size >= maxBytes) return size;
    const { done, value } = await reader.read();
    if (done) return size;
    chunks.push(value);
    return readUpTo(size + value.byteLength);
  };
  await readUpTo(0);
  await reader.cancel();
  return new TextDecoder().decode(Buffer.concat(chunks).subarray(0, maxBytes));
}

export async function requestJson<T>(http: EngineHttp, request: EngineRequest<T>): Promise<T> {
  const search = new URLSearchParams(
    request.query?.map(([key, value]): [string, string] => [key, value]) ?? [],
  ).toString();
  const suffix = search === "" ? "" : `?${search}`;
  const url = `${http.baseUrl}${request.path}${suffix}`;
  const init: RequestInit = {
    method: request.method,
    headers: requestHeaders(http, request),
    ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
    ...(request.form === undefined ? {} : { body: request.form }),
  };
  const started = Date.now();
  const timed: Fetch = (input, options) =>
    http.fetch(input, { ...options, signal: AbortSignal.timeout(request.timeoutMs ?? http.timeoutMs) });
  const retry = request.once === true ? { ...http.retry, attempts: 1 } : http.retry;
  const response = await fetchWithRetry(timed, { url, init }, retry);
  const fields = { engine: http.engine, method: request.method, path: request.path, status: response.status };
  http.logger.info("engine request", { ...fields, ms: Date.now() - started });
  if (!response.ok) {
    const body = await boundedText(response, LIMITS.externalTextBytes);
    throw new EngineHttpError(response.status, { url: `${http.baseUrl}${request.path}`, body });
  }
  return request.schema.parse(await response.json());
}

export function isNotFound(error: unknown): boolean {
  return error instanceof HttpError && error.status === 404;
}

export async function health(http: EngineHttp, probe: () => Promise<string>): Promise<HealthResult> {
  try {
    return { kind: "ok", detail: await probe() };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    http.logger.warn("engine health failed", { engine: http.engine, reason });
    return { kind: "down", reason };
  }
}

export type IdempotencyLedger = {
  readonly seen: (key: string) => Promise<boolean>;
  readonly record: (key: string) => Promise<void>;
};

export function memoryLedger(): IdempotencyLedger {
  const keys = new Set<string>();
  return {
    seen: (key) => Promise.resolve(keys.has(key)),
    record: (key) => {
      keys.add(key);
      return Promise.resolve();
    },
  };
}

export type PageFetch<T> = (page: number, collected: readonly T[]) => Promise<readonly T[]>;

export async function collectPages<T>(
  fetchPage: PageFetch<T>,
  more: (page: number, rows: readonly T[]) => boolean,
): Promise<T[]> {
  const collected: T[] = [];
  const nextPage = async (page: number): Promise<T[]> => {
    const rows = await fetchPage(page, collected);
    collected.push(...rows);
    if (rows.length === 0 || !more(page, rows) || page >= LIMITS.engineListPages) return collected;
    return nextPage(page + 1);
  };
  return nextPage(1);
}

export async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const rows: T[] = [];
  for await (const row of iterable) rows.push(row);
  return rows;
}

const baseUrlSchema = z.url({ protocol: /^https?$/ });

export function parseSetting<T>(name: string, setting: { readonly schema: z.ZodType<T>; readonly value: unknown }): T {
  const parsed = setting.schema.safeParse(setting.value);
  if (!parsed.success) throw new Error(`${name} is not valid`);
  return parsed.data;
}

export function parseBaseUrl(name: string, value: string): string {
  const parsed = baseUrlSchema.safeParse(value);
  if (!parsed.success) throw new Error(`${name} must be an http(s) URL`);
  return parsed.data;
}

export function blankToNull(value: string | undefined): string | null {
  return value === undefined || value.trim() === "" ? null : value.trim();
}
