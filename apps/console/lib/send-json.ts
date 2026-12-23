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
  | {
      readonly kind: "rejected";
      readonly code: ProblemCode;
      readonly fields: readonly string[];
      readonly reason?: string | undefined;
    }
  | { readonly kind: "failed" };
export type SendResult = { readonly kind: "ok" } | SendFailure;
export type Answer<T> = { readonly kind: "ok"; readonly data: T } | SendFailure;

type JsonRequest = { readonly url: string; readonly method: "POST" | "PATCH" | "DELETE"; readonly body: unknown };

const problemSchema = z.object({
  error: z.object({ code: z.enum(PROBLEM_CODES), fields: z.array(z.string()).default([]) }),
  refused: z.object({ message: z.string() }).optional(),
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

const NOT_SAVED = "The change was not saved. Check your connection and try again.";

export function failureText(failure: SendFailure, notSent = NOT_SAVED): string {
  return failure.kind === "failed" ? notSent : (failure.reason ?? refusals[failure.code]);
}

const ACCESS_OR_CONFLICT: ReadonlySet<ProblemCode> = new Set(["unauthenticated", "forbidden", "conflict"]);

export function notSentText(failure: SendFailure, notSent: string): string {
  return failure.kind === "rejected" && ACCESS_OR_CONFLICT.has(failure.code) ? failureText(failure) : notSent;
}

async function answerOf<S extends z.ZodType>(sent: Promise<Response>, schema: S): Promise<Answer<z.output<S>>> {
  try {
    const response = await sent;
    const json: unknown = await response.json().catch(() => undefined);
    if (response.ok) {
      const parsed = schema.safeParse(json);
      return parsed.success ? { kind: "ok", data: parsed.data } : { kind: "failed" };
    }
    const problem = problemSchema.safeParse(json);
    if (!problem.success) return { kind: "failed" };
    const { error, refused } = problem.data;
    return { kind: "rejected", code: error.code, fields: error.fields, reason: refused?.message };
  } catch {
    return { kind: "failed" };
  }
}

export function requestJson<S extends z.ZodType>(request: JsonRequest, schema: S): Promise<Answer<z.output<S>>> {
  return answerOf(
    fetch(request.url, {
      method: request.method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(request.body),
    }),
    schema,
  );
}

export function sendFile(url: string, file: File): Promise<SendResult> {
  const body = new FormData();
  body.set("asset", file);
  return answerOf(fetch(url, { method: "POST", body }), z.unknown());
}

export function postJson<S extends z.ZodType>(url: string, body: unknown, schema: S): Promise<Answer<z.output<S>>> {
  return requestJson({ url, method: "POST", body }, schema);
}

export function sendJson(request: JsonRequest): Promise<SendResult> {
  return requestJson(request, z.unknown());
}
