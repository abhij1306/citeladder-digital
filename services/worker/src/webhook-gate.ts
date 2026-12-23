import { createHmac, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { Fetch } from "@citeladder/adapters/kit";
import { LIMITS, SECRET_PREFIXES, SHOPIFY_WEBHOOK_SECRET_PREFIX, type Logger, clientEnvName } from "@citeladder/core";

export const SHOPIFY_HMAC_HEADER = "x-shopify-hmac-sha256";

const WEBHOOK_PATH = /^\/webhook\/(([a-z0-9_]{2,32})-[a-z]+(?:-[a-z]+)*-[0-9a-f]{18})$/;
const REQUEST_TIMEOUT_MS = 10_000;
const FORWARD_TIMEOUT_MS = 4_000;
const FORWARDED_HEADERS = ["content-type", "x-shopify-topic", "x-shopify-shop-domain", "x-shopify-webhook-id"];

export type WebhookGateDeps = {
  readonly secret: (name: string) => Promise<string | null>;
  readonly n8nBaseUrl: string;
  readonly fetch: Fetch;
  readonly logger: Logger;
};

type Verified = { readonly kind: "forward"; readonly hook: string; readonly body: Buffer; readonly client: string };
type Verdict =
  | Verified
  | { readonly kind: "reject"; readonly status: 401 | 404 | 413; readonly reason: string; readonly client?: string };

export function shopifySecretName(clientSlug: string): string {
  return clientEnvName({ prefix: SHOPIFY_WEBHOOK_SECRET_PREFIX, clientSlug });
}

async function signingSecret(deps: WebhookGateDeps, clientSlug: string): Promise<string | null> {
  const own = await deps.secret(shopifySecretName(clientSlug));
  if (own !== null && own !== "") return own;
  return deps.secret(clientEnvName({ prefix: SECRET_PREFIXES.shopifyClientSecret, clientSlug }));
}

export function shopifyHmacValid(input: { readonly body: Buffer; readonly header: string; readonly secret: string }) {
  const expected = createHmac("sha256", input.secret).update(input.body).digest();
  const given = Buffer.from(input.header, "base64");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

class BodyTooLargeError extends Error {}

async function readBody(request: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += part.length;
    if (size > limit) throw new BodyTooLargeError();
    chunks.push(part);
  }
  return Buffer.concat(chunks);
}

function headerValue(request: IncomingMessage, name: string): string | undefined {
  const value = request.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

async function judge(deps: WebhookGateDeps, request: IncomingMessage): Promise<Verdict> {
  const path = (request.url ?? "/").split("?")[0] ?? "/";
  const match = WEBHOOK_PATH.exec(path);
  const hook = match?.[1];
  const client = match?.[2];
  if (request.method !== "POST" || client === undefined || hook === undefined)
    return { kind: "reject", status: 404, reason: "not a flow webhook" };
  const declared = Number(headerValue(request, "content-length") ?? "0");
  if (declared > LIMITS.shopifyWebhookBytes) return { kind: "reject", status: 413, reason: "body too large", client };
  const header = headerValue(request, SHOPIFY_HMAC_HEADER) ?? "";
  if (header === "") return { kind: "reject", status: 401, reason: "no HMAC header", client };
  const [secret, body] = await Promise.all([
    signingSecret(deps, client),
    readBody(request, LIMITS.shopifyWebhookBytes),
  ]);
  if (secret === null || secret === "") {
    return { kind: "reject", status: 401, reason: "no webhook secret stored for this client", client };
  }
  if (!shopifyHmacValid({ body, header, secret }))
    return { kind: "reject", status: 401, reason: "HMAC mismatch", client };
  return { kind: "forward", hook, body, client };
}

async function forward(
  deps: WebhookGateDeps,
  input: { readonly request: IncomingMessage; readonly verdict: Verified },
) {
  const { request, verdict } = input;
  const headers = Object.fromEntries(
    FORWARDED_HEADERS.flatMap((name) => {
      const value = headerValue(request, name);
      return value === undefined ? [] : [[name, value]];
    }),
  );
  const base = deps.n8nBaseUrl.endsWith("/") ? deps.n8nBaseUrl : `${deps.n8nBaseUrl}/`;
  const target = new URL(`webhook/${encodeURIComponent(verdict.hook)}`, base);
  const upstream = await deps.fetch(target.href, {
    method: "POST",
    headers,
    body: new Uint8Array(verdict.body),
    signal: AbortSignal.timeout(FORWARD_TIMEOUT_MS),
  });
  return upstream.status;
}

function reply(response: ServerResponse, status: number): void {
  response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ status }));
}

export function webhookGateHandler(deps: WebhookGateDeps) {
  return async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    try {
      const verdict = await judge(deps, request);
      if (verdict.kind === "reject") {
        deps.logger.warn("shopify webhook rejected", { client: verdict.client ?? null, reason: verdict.reason });
        reply(response, verdict.status);
        return;
      }
      const status = await forward(deps, { request, verdict });
      deps.logger.info("shopify webhook forwarded", { client: verdict.client, status });
      reply(response, status >= 500 ? 502 : status);
    } catch (error) {
      const tooLarge = error instanceof BodyTooLargeError;
      deps.logger.warn("shopify webhook failed", { reason: tooLarge ? "body too large" : String(error) });
      reply(response, tooLarge ? 413 : 502);
    }
  };
}

export function listenWebhookGate(port: number, deps: WebhookGateDeps): Promise<Server> {
  const handle = webhookGateHandler(deps);
  const server = createServer(
    { requestTimeout: REQUEST_TIMEOUT_MS, headersTimeout: REQUEST_TIMEOUT_MS },
    (request, response) => {
      void handle(request, response);
    },
  );
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, () => resolve(server));
  });
}
