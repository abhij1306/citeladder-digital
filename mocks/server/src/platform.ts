import type { Context, MiddlewareHandler } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { z } from "zod";
import type { MockStore } from "./store.ts";

export type Platform = {
  readonly prefix: string;
  readonly authorized: (c: Context) => boolean;
  readonly error: (status: ContentfulStatusCode, message: string) => unknown;
};

export function guard(platform: Platform, store: MockStore): MiddlewareHandler {
  return async (c, next) => {
    if (!platform.authorized(c)) return c.json(platform.error(401, "Missing or invalid access token"), 401);
    const fault = store.takeFault(c.req.path);
    if (fault !== undefined) return c.json(platform.error(fault.status, "Injected fault"), fault.status);
    await next();
  };
}

export function hasBearer(c: Context): boolean {
  return /^Bearer \S+$/.test(c.req.header("authorization") ?? "");
}

export function readParams(c: Context): Promise<unknown> {
  const type = c.req.header("content-type") ?? "";
  if (type.includes("application/json")) return c.req.json<unknown>().catch(() => null);
  if (type.includes("form")) return c.req.parseBody();
  return Promise.resolve(c.req.query());
}

export function slugOf(name: string): string {
  return name
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== "")
    .join("_");
}

export function rupees(paise: number): string {
  return (paise / 100).toFixed(2);
}

export function encodeCursor(offset: number): string {
  return Buffer.from(`offset:${offset}`).toString("base64url");
}

export function decodeCursor(cursor: string | undefined): number {
  if (cursor === undefined) return 0;
  const match = /^offset:(\d{1,9})$/.exec(Buffer.from(cursor, "base64url").toString("utf8"));
  return match?.[1] === undefined ? 0 : Number(match[1]);
}

export function pick(source: Readonly<Record<string, unknown>>, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(keys.filter((key) => key in source).map((key) => [key, source[key]]));
}

export function sumBy<T>(rows: readonly T[], value: (row: T) => number): number {
  return rows.reduce((total, row) => total + value(row), 0);
}

export function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function localDay(now: Date, timeZone: string): Date {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  return new Date(`${day.format(now)}T00:00:00Z`);
}

export function shiftDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86_400_000);
}

export const jsonText = z.string().transform((text, ctx): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    ctx.addIssue({ code: "custom", message: "Invalid JSON" });
    return z.NEVER;
  }
});
