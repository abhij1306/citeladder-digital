import type { UserRole } from "@citeladder/core";
import type { UserRow } from "@citeladder/db";
import { NextResponse } from "next/server";
import type { z } from "zod";
import { currentViewer } from "./auth/viewer";
import type { ProblemCode } from "./send-json";

export type Problem = { readonly error: { readonly code: ProblemCode; readonly fields?: readonly string[] } };

const statusOf: Record<ProblemCode, number> = {
  unauthenticated: 401,
  forbidden: 403,
  invalid: 400,
  conflict: 409,
  not_found: 404,
  unavailable: 503,
  unconfirmed: 504,
};

export function problem(code: ProblemCode, fields?: readonly string[]): NextResponse<Problem> {
  return NextResponse.json({ error: fields === undefined ? { code } : { code, fields } }, { status: statusOf[code] });
}

type Allowed = { readonly kind: "allowed"; readonly user: UserRow };
type Denied = { readonly kind: "denied"; readonly response: NextResponse<Problem> };

export async function authorize(role: UserRole): Promise<Allowed | Denied> {
  const viewer = await currentViewer();
  if (viewer.kind === "signed_out") return { kind: "denied", response: problem("unauthenticated") };
  if (viewer.kind === "refused") return { kind: "denied", response: problem("forbidden") };
  if (role === "admin" && viewer.user.role !== "admin") return { kind: "denied", response: problem("forbidden") };
  return { kind: "allowed", user: viewer.user };
}

type Parsed<T> = { readonly kind: "parsed"; readonly data: T } | Denied;

function sameOrigin(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site !== null) return site === "same-origin";
  const origin = request.headers.get("origin");
  if (origin === null) return true;
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  return URL.canParse(origin) && new URL(origin).host === host;
}

export async function readForm(request: Request, maxBytes: number): Promise<Parsed<FormData>> {
  const form = request.headers.get("content-type")?.split(";")[0]?.trim() === "multipart/form-data";
  if (!form || !sameOrigin(request)) return { kind: "denied", response: problem("forbidden") };
  if (Number(request.headers.get("content-length") ?? Number.POSITIVE_INFINITY) > maxBytes) {
    return { kind: "denied", response: problem("invalid", ["asset"]) };
  }
  const data = await request.formData().catch(() => null);
  return data === null ? { kind: "denied", response: problem("invalid") } : { kind: "parsed", data };
}

export async function readJson<S extends z.ZodType>(request: Request, schema: S): Promise<Parsed<z.output<S>>> {
  const json = request.headers.get("content-type")?.split(";")[0]?.trim() === "application/json";
  if (!json || !sameOrigin(request)) return { kind: "denied", response: problem("forbidden") };
  const body: unknown = await request.json().catch(() => undefined);
  const parsed = schema.safeParse(body);
  if (parsed.success) return { kind: "parsed", data: parsed.data };
  const fields = [...new Set(parsed.error.issues.map((issue) => issue.path[0]))].filter(
    (field): field is string => typeof field === "string",
  );
  return { kind: "denied", response: problem("invalid", fields) };
}

export function declaredBytes(request: Request): number | null {
  const length = Number(request.headers.get("content-length") ?? Number.NaN);
  return Number.isSafeInteger(length) && length >= 0 ? length : null;
}
