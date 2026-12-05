import { engineAnswerSchema, type EngineAnswer } from "@citeladder/core";
import { z } from "zod";

export type Notice = { readonly tone: "done" | "problem"; readonly text: string };

const problemSchema = z.object({ error: z.object({ fields: z.array(z.string()).default([]) }) });

export type Sent =
  | { readonly kind: "outcome"; readonly outcome: EngineAnswer }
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
    const parsed = engineAnswerSchema.safeParse(json);
    return parsed.success ? { kind: "outcome", outcome: parsed.data.outcome } : { kind: "failed" };
  } catch {
    return { kind: "failed" };
  }
}

function problemText(outcome: Exclude<EngineAnswer, { kind: "applied" | "unchanged" | "queued" }>, engine: string) {
  switch (outcome.kind) {
    case "drifted":
      return `This changed in ${engine} since the page loaded: ${outcome.note}. Reload to see it.`;
    case "refused":
      return `${engine} did not accept the change: ${outcome.note}`;
    case "not_connected":
      return `${engine} is not connected for this client, so nothing changed.`;
    case "unsupported":
      return `${engine} does not take this change here, so nothing changed.`;
    case "past":
      return "Choose a valid time in the future.";
    case "failed":
      return `${engine} did not confirm the change. Check it in ${engine} before trying again.`;
    case "unavailable":
      return `The worker did not take the change. Reload the page to check it in ${engine} before trying again.`;
    default: {
      const unreachable: never = outcome;
      return unreachable;
    }
  }
}

export function outcomeNotice(outcome: EngineAnswer, engine: string): Notice | null {
  switch (outcome.kind) {
    case "applied":
    case "unchanged":
      return null;
    case "queued":
      return { tone: "done", text: queuedText(engine) };
    default:
      return { tone: "problem", text: problemText(outcome, engine) };
  }
}

export function awaitsWorker(sent: Sent): boolean {
  return sent.kind === "failed" || (sent.kind === "outcome" && ["queued", "unavailable"].includes(sent.outcome.kind));
}

export function queuedText(engine: string): string {
  return `The worker is still applying this in ${engine}. Reload in a minute to see it.`;
}

export const SEND_FAILED = "The change was not sent. Check your connection and try again.";
