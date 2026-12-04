import { createServer, type Server, type ServerResponse } from "node:http";

export const HEALTH_PATH = "/health";

export type HealthProbe = () => Promise<boolean>;

function reply(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
}

export function listenHealth(port: number, probe: HealthProbe): Promise<Server> {
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://worker.invalid").pathname;
    if (request.method !== "GET" || path !== HEALTH_PATH) {
      reply(response, 404, { error: "not_found" });
      return;
    }
    probe().then(
      (ok) => reply(response, ok ? 200 : 503, { ok }),
      () => reply(response, 503, { ok: false }),
    );
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, () => resolve(server));
  });
}
