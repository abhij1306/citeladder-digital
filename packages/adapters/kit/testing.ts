import { readFileSync } from "node:fs";
import { createLogger } from "@citeladder/core";
import { z } from "zod";
import { engineHttp, type EngineHttp, type Fetch } from "./index.ts";

export const exchangeSchema = z.object({
  method: z.enum(["GET", "POST", "PUT", "PATCH"]),
  path: z.string().startsWith("/"),
  status: z.number().int().min(100).max(599),
  response: z.unknown().optional(),
});
export type Exchange = z.infer<typeof exchangeSchema>;

export type RecordedCall = {
  readonly method: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: unknown;
};

export function loadScenarios(url: URL): (scenario: string) => Exchange[] {
  const scenarios = z.record(z.string(), z.array(exchangeSchema)).parse(JSON.parse(readFileSync(url, "utf8")));
  return (scenario) => {
    const exchanges = scenarios[scenario];
    if (exchanges === undefined) throw new Error(`no recorded scenario ${scenario}`);
    return exchanges;
  };
}

function headerRecord(headers: RequestInit["headers"]): Record<string, string> {
  return Object.fromEntries(new Headers(headers).entries());
}

export type Replay = {
  readonly fetch: Fetch;
  readonly calls: RecordedCall[];
  readonly unused: () => readonly string[];
};

export function replay(baseUrl: string, exchanges: readonly Exchange[]): Replay {
  const pending = [...exchanges];
  const calls: RecordedCall[] = [];
  const fetcher: Fetch = (input, init) => {
    const method = init?.method ?? "GET";
    const path = input.slice(baseUrl.length);
    calls.push({
      method,
      path,
      headers: headerRecord(init?.headers),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
    });
    const index = pending.findIndex((exchange) => exchange.method === method && exchange.path === path);
    const exchange = pending[index];
    if (exchange === undefined) return Promise.reject(new Error(`no recorded exchange for ${method} ${path}`));
    pending.splice(index, 1);
    const body = exchange.response === undefined ? null : JSON.stringify(exchange.response);
    return Promise.resolve(new Response(body, { status: exchange.status }));
  };
  return {
    fetch: fetcher,
    calls,
    unused: () => pending.map((exchange) => `${exchange.method} ${exchange.path}`),
  };
}

export const NO_WAIT = { attempts: 3, baseDelayMs: 1, sleep: () => Promise.resolve() } as const;

export function replayHttp(
  target: Pick<EngineHttp, "engine" | "baseUrl" | "headers">,
  exchanges: readonly Exchange[],
): { readonly http: EngineHttp; readonly replay: Replay } {
  const recorded = replay(target.baseUrl, exchanges);
  const http = engineHttp(target, {
    fetch: recorded.fetch,
    logger: createLogger("adapter-test", () => undefined),
    retry: NO_WAIT,
  });
  return { http, replay: recorded };
}

export async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const rows: T[] = [];
  for await (const row of iterable) rows.push(row);
  return rows;
}
