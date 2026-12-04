import { z } from "zod";

const outcomeSchema = z.object({
  outcome: z.discriminatedUnion("kind", [
    z.object({ kind: z.enum(["applied", "unchanged"]), ref: z.string() }),
    z.object({ kind: z.enum(["drifted", "refused"]), note: z.string() }),
    z.object({ kind: z.enum(["not_connected", "failed"]) }),
  ]),
});
export type EngineOutcome = z.output<typeof outcomeSchema>["outcome"];

const problemSchema = z.object({ error: z.object({ fields: z.array(z.string()).default([]) }) });

export type Sent =
  | { readonly kind: "outcome"; readonly outcome: EngineOutcome }
  | { readonly kind: "invalid"; readonly fields: readonly string[] }
  | { readonly kind: "failed" };

export async function sendWrite(request: {
  readonly url: string;
  readonly method: "POST" | "PATCH";
  readonly body: unknown;
}): Promise<Sent> {
  try {
    const response = await fetch(request.url, {
      method: request.method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(request.body),
    });
    const json: unknown = await response.json().catch(() => undefined);
    if (!response.ok) {
      const problem = problemSchema.safeParse(json);
      return problem.success && response.status === 400
        ? { kind: "invalid", fields: problem.data.error.fields }
        : { kind: "failed" };
    }
    const parsed = outcomeSchema.safeParse(json);
    return parsed.success ? { kind: "outcome", outcome: parsed.data.outcome } : { kind: "failed" };
  } catch {
    return { kind: "failed" };
  }
}

export function outcomeNotice(outcome: EngineOutcome, engine: string): string | null {
  switch (outcome.kind) {
    case "applied":
    case "unchanged":
      return null;
    case "drifted":
      return `This changed in ${engine} since the page loaded: ${outcome.note}. Reload to see it.`;
    case "refused":
      return `${engine} did not accept the change: ${outcome.note}`;
    case "not_connected":
      return `${engine} is not connected for this client, so nothing changed.`;
    case "failed":
      return `${engine} did not confirm the change. Check it in ${engine} before trying again.`;
    default: {
      const unreachable: never = outcome;
      return unreachable;
    }
  }
}

export const SEND_FAILED = "The change was not sent. Check your connection and try again.";
