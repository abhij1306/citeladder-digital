import { createHash } from "node:crypto";
import { Hono } from "hono";
import { z } from "zod";
import { readParams } from "../platform.ts";

export const GOOGLE_OAUTH_PREFIX = "/google/oauth2";

const assertionRequest = z.object({
  grant_type: z.literal("urn:ietf:params:oauth:grant-type:jwt-bearer"),
  assertion: z.string().regex(/^[\w-]+\.[\w-]+\.[\w-]+$/),
});

const refreshRequest = z.object({
  grant_type: z.literal("refresh_token"),
  client_id: z.string().min(1),
  client_secret: z.string().min(1),
  refresh_token: z.string().min(1),
});

export function googleOauthRoutes() {
  const app = new Hono();
  app.post("/token", async (c) => {
    const parsed = z.union([refreshRequest, assertionRequest]).safeParse(await readParams(c));
    if (!parsed.success) {
      return c.json({ error: "invalid_grant", error_description: "Bad Request" }, 400);
    }
    const digest = createHash("sha256")
      .update("assertion" in parsed.data ? parsed.data.assertion : parsed.data.refresh_token)
      .digest("hex")
      .slice(0, 16);
    return c.json({ access_token: `mock-access-${digest}`, expires_in: 3599, token_type: "Bearer" });
  });
  return app;
}
