import { engineAnswerSchema, type EngineAnswer } from "@citeladder/core";
import { notSentText, requestJson, type SendFailure } from "./send-json";

export type Notice = { readonly tone: "done" | "problem"; readonly text: string };

export type Sent = { readonly kind: "outcome"; readonly outcome: EngineAnswer } | SendFailure;

export async function sendWrite(request: {
  readonly url: string;
  readonly method: "POST" | "PATCH";
  readonly body: unknown;
}): Promise<Sent> {
  const answer = await requestJson(request, engineAnswerSchema);
  return answer.kind === "ok" ? { kind: "outcome", outcome: answer.data.outcome } : answer;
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
    case "expired":
      return `The change waited too long for the worker, so nothing changed in ${engine}. Send it again if it is still wanted.`;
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

export type HeldKey = { readonly key: string; readonly change: string | null };

export function freshKey(): HeldKey {
  return { key: crypto.randomUUID(), change: null };
}

export function keyForChange(held: HeldKey, change: unknown): HeldKey {
  const text = JSON.stringify(change);
  return held.change === null || held.change === text
    ? { key: held.key, change: text }
    : { key: crypto.randomUUID(), change: text };
}

export function awaitsWorker(sent: Sent): boolean {
  switch (sent.kind) {
    case "failed":
      return true;
    case "rejected":
      return sent.code !== "invalid";
    case "outcome":
      return sent.outcome.kind === "queued" || sent.outcome.kind === "unavailable";
    default: {
      const unreachable: never = sent;
      return unreachable;
    }
  }
}

export function queuedText(engine: string): string {
  return `The worker is still applying this in ${engine}. Reload in a minute to see it.`;
}

const SEND_FAILED = "The change was not sent. Check your connection and try again.";

export function writeFailureText(failure: SendFailure): string {
  return notSentText(failure, SEND_FAILED);
}
