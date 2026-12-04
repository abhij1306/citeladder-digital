import { z } from "zod";

export type SendResult =
  | { readonly kind: "ok" }
  | { readonly kind: "rejected"; readonly code: "invalid" | "conflict"; readonly fields: readonly string[] }
  | { readonly kind: "failed" };

const problemSchema = z.object({
  error: z.object({ code: z.enum(["invalid", "conflict"]), fields: z.array(z.string()).default([]) }),
});

export async function sendJson(request: {
  readonly url: string;
  readonly method: "POST" | "PATCH";
  readonly body: unknown;
}): Promise<SendResult> {
  try {
    const response = await fetch(request.url, {
      method: request.method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(request.body),
    });
    if (response.ok) return { kind: "ok" };
    const problem = problemSchema.safeParse(await response.json().catch(() => undefined));
    return problem.success
      ? { kind: "rejected", code: problem.data.error.code, fields: problem.data.error.fields }
      : { kind: "failed" };
  } catch {
    return { kind: "failed" };
  }
}
