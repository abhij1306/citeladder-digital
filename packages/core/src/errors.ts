import { LIMITS } from "./limits.ts";

export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return clipped(String(error));
  const cause = error.cause instanceof Error ? error.cause.message : "";
  return clipped([cause, error.message].find((message) => message !== "") ?? error.name);
}

function clipped(text: string): string {
  return text.length <= LIMITS.errorChars ? text : `${text.slice(0, LIMITS.errorChars - 1)}…`;
}
