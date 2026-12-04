import { createHmac, timingSafeEqual } from "node:crypto";
import { clientSlugSchema } from "@citeladder/core";
import { z } from "zod";

export const runContextSchema = z.object({
  clientId: clientSlugSchema,
  runId: z.uuid(),
  expiresAt: z.number().int().positive(),
});
export type RunContext = z.infer<typeof runContextSchema>;

export const RUN_TOKEN_SECRET_MIN_BYTES = 32;

function signature(payload: string, secret: string): Buffer {
  return createHmac("sha256", secret).update(payload).digest();
}

function assertSecret(secret: string): void {
  if (Buffer.byteLength(secret) < RUN_TOKEN_SECRET_MIN_BYTES) {
    throw new Error(`run token secret must be at least ${RUN_TOKEN_SECRET_MIN_BYTES} bytes`);
  }
}

export function signRunToken(context: RunContext, secret: string): string {
  assertSecret(secret);
  const payload = Buffer.from(JSON.stringify(runContextSchema.parse(context))).toString("base64url");
  return `${payload}.${signature(payload, secret).toString("base64url")}`;
}

export function verifyRunToken(token: string, secret: string, nowMs: number = Date.now()): RunContext | undefined {
  assertSecret(secret);
  const [payload, mac, ...rest] = token.split(".");
  if (payload === undefined || mac === undefined || rest.length > 0) return undefined;
  const expected = signature(payload, secret);
  const given = Buffer.from(mac, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return undefined;
  const decoded = z
    .string()
    .transform((text, ctx) => {
      try {
        return JSON.parse(text) as unknown;
      } catch {
        ctx.addIssue({ code: "custom", message: "payload is not JSON" });
        return z.NEVER;
      }
    })
    .pipe(runContextSchema)
    .safeParse(Buffer.from(payload, "base64url").toString("utf8"));
  if (!decoded.success || decoded.data.expiresAt * 1000 <= nowMs) return undefined;
  return decoded.data;
}
