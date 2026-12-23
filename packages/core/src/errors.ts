import { LIMITS } from "./limits.ts";

export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return clipped(String(error));
  const cause = error.cause instanceof Error ? error.cause.message : "";
  return clipped([cause, error.message].find((message) => message !== "") ?? error.name);
}

function clipped(text: string): string {
  return clippedText(text, LIMITS.errorChars);
}

export function clippedText(text: string, chars: number): string {
  return text.length <= chars ? text : `${text.slice(0, chars - 1)}…`;
}
