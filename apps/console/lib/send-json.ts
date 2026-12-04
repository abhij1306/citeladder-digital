import { z } from "zod";

export const PROBLEM_CODES = [
  "unauthenticated",
  "forbidden",
  "invalid",
  "conflict",
  "not_found",
  "unavailable",
  "unconfirmed",
] as const;
export type ProblemCode = (typeof PROBLEM_CODES)[number];

export type SendFailure =
  | { readonly kind: "rejected"; readonly code: ProblemCode; readonly fields: readonly string[] }
  | { readonly kind: "failed" };
export type SendResult = { readonly kind: "ok" } | SendFailure;

const problemSchema = z.object({
  error: z.object({ code: z.enum(PROBLEM_CODES), fields: z.array(z.string()).default([]) }),
});

const refusals: Record<ProblemCode, string> = {
  unauthenticated: "Your sign-in has expired. Reload the page to sign in again.",
  forbidden: "You are not allowed to make this change. Reload the page to check your access.",
  invalid: "Some values were not accepted. Check them and try again.",
  conflict: "This change conflicts with the current data. Reload the page and try again.",
  not_found: "This item no longer exists. Reload the page.",
  unavailable: "The job queue did not answer, so nothing was queued. Try again in a minute.",
  unconfirmed: "The job queue did not confirm in time. Check Last run in a minute before trying again.",
};

export function failureText(failure: SendFailure): string {
  return failure.kind === "failed"
    ? "The change was not saved. Check your connection and try again."
    : refusals[failure.code];
}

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
