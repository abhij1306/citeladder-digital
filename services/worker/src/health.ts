import { createServer, type Server, type ServerResponse } from "node:http";

export const HEALTH_PATH = "/health";

export const HEALTH_TIMEOUT_MS = 3_000;

export type HealthProbe = () => Promise<boolean>;

function withTimeout(probe: HealthProbe, timeoutMs: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), timeoutMs);
  });
  return Promise.race([probe(), expired]).finally(() => clearTimeout(timer));
}

function reply(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
}

export function listenHealth(port: number, probe: HealthProbe, timeoutMs = HEALTH_TIMEOUT_MS): Promise<Server> {
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://worker.invalid").pathname;
    if (request.method !== "GET" || path !== HEALTH_PATH) {
      reply(response, 404, { error: "not_found" });
      return;
    }
    withTimeout(probe, timeoutMs).then(
      (ok) => reply(response, ok ? 200 : 503, { ok }),
      () => reply(response, 503, { ok: false }),
    );
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, () => resolve(server));
  });
}
