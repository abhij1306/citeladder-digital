import { createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createLogger, LIMITS } from "@citeladder/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { listenWebhookGate, shopifyHmacValid, shopifySecretName } from "./webhook-gate.ts";

const SECRET = "shpss_test-only-client-secret";
const PATH = "/webhook/demo_home_textiles-abandoned-checkout-0123456789abcdef01";
const BODY = JSON.stringify({ id: 4242, email: "buyer@example.com", note: "₹ 3,499" });

type Received = { readonly path: string; readonly body: string; readonly headers: Record<string, unknown> };

function sign(body: string, secret = SECRET): string {
  return createHmac("sha256", secret).update(body, "utf8").digest("base64");
}

function origin(server: Server): string {
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("server is not listening on a port");
  return `http://127.0.0.1:${(address satisfies AddressInfo).port}`;
}

describe("shopify webhook gate", () => {
  let n8n: Server;
  let secrets: ReadonlyMap<string, string> = new Map();
  let gate: Server;
  let received: Received[] = [];

  beforeAll(async () => {
    n8n = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        received.push({
          path: request.url ?? "",
          body: Buffer.concat(chunks).toString("utf8"),
          headers: { ...request.headers },
        });
        response.writeHead(200).end("{}");
      });
    });
    await new Promise<void>((resolve) => n8n.listen(0, "127.0.0.1", resolve));
    gate = await listenWebhookGate(0, {
      secret: async (name) => secrets.get(name) ?? null,
      n8nBaseUrl: origin(n8n),
      fetch,
      logger: createLogger("test", () => undefined),
    });
  });

  beforeEach(() => {
    received = [];
    secrets = new Map([[shopifySecretName("demo_home_textiles"), SECRET]]);
  });

  afterAll(async () => {
    await Promise.all([n8n, gate].map((server) => new Promise((resolve) => server.close(resolve))));
  });

  const post = (input: { path?: string; body?: string; hmac?: string | null; method?: string }) =>
    fetch(`${origin(gate)}${input.path ?? PATH}`, {
      method: input.method ?? "POST",
      headers: {
        "content-type": "application/json",
        "x-shopify-topic": "checkouts/create",
        ...(input.hmac === null ? {} : { "x-shopify-hmac-sha256": input.hmac ?? sign(input.body ?? BODY) }),
      },
      ...(input.method === "GET" ? {} : { body: input.body ?? BODY }),
    });

  it("accepts the secret of the app connected in the Console only when no webhook secret is set", async () => {
    const connected = "SHOPIFY_DIRECT_CLIENT_SECRET_DEMO_HOME_TEXTILES";
    secrets = new Map([[connected, SECRET]]);
    expect((await post({})).status).toBe(200);
    secrets = new Map([
      [connected, SECRET],
      [shopifySecretName("demo_home_textiles"), ""],
    ]);
    expect((await post({})).status).toBe(200);
    secrets = new Map([
      [connected, SECRET],
      [shopifySecretName("demo_home_textiles"), "another-secret"],
    ]);
    expect((await post({})).status).toBe(401);
  });

  it("forwards a correctly signed webhook to n8n with the raw body and Shopify headers", async () => {
    expect((await post({})).status).toBe(200);
    expect(received).toEqual([
      expect.objectContaining({
        path: PATH,
        body: BODY,
        headers: expect.objectContaining({ "x-shopify-topic": "checkouts/create", "content-type": "application/json" }),
      }),
    ]);
  });

  it("rejects a wrong, missing or other-secret signature before any flow runs", async () => {
    expect((await post({ hmac: sign(`${BODY} `) })).status).toBe(401);
    expect((await post({ hmac: null })).status).toBe(401);
    expect((await post({ hmac: sign(BODY, "another-shop-secret") })).status).toBe(401);
    expect((await post({ hmac: "not base64 at all" })).status).toBe(401);
    expect(received).toEqual([]);
  });

  it("rejects clients without a stored secret, other paths and other methods", async () => {
    const other = "/webhook/other_client-win-back-0123456789abcdef01";
    expect((await post({ path: other })).status).toBe(401);
    expect(
      (await post({ path: "/webhook-test/demo_home_textiles-abandoned-checkout-0123456789abcdef01" })).status,
    ).toBe(404);
    expect((await post({ path: "/rest/workflows" })).status).toBe(404);
    expect((await post({ method: "GET" })).status).toBe(404);
    expect(received).toEqual([]);
  });

  it("refuses bodies over the limit", async () => {
    const body = "x".repeat(LIMITS.shopifyWebhookBytes + 1);
    expect((await post({ body })).status).toBe(413);
    expect(received).toEqual([]);
  });

  it("compares the HMAC in constant time over the exact bytes", () => {
    const body = Buffer.from(BODY);
    expect(shopifyHmacValid({ body, header: sign(BODY), secret: SECRET })).toBe(true);
    expect(shopifyHmacValid({ body, header: sign(BODY).slice(0, 20), secret: SECRET })).toBe(false);
    expect(shopifyHmacValid({ body: Buffer.from(`${BODY}\n`), header: sign(BODY), secret: SECRET })).toBe(false);
  });
});
