import { z } from "zod";

const pgFields = z.object({ code: z.string(), constraint_name: z.string().optional() });

const pgErrorSchema = z.union([pgFields, z.object({ cause: pgFields }).transform((error) => error.cause)]);

export function pgErrorCode(error: unknown): string {
  const parsed = pgErrorSchema.safeParse(error);
  return parsed.success ? parsed.data.code : "unknown";
}

export function pgErrorConstraint(error: unknown): string | undefined {
  const parsed = pgErrorSchema.safeParse(error);
  return parsed.success ? parsed.data.constraint_name : undefined;
}

export const UNIQUE_VIOLATION = "23505";
