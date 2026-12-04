import { LIMITS } from "@citeladder/core";
import { z } from "zod";

const name = z
  .string()
  .trim()
  .min(1)
  .max(LIMITS.segmentNameChars)
  .regex(/[a-z0-9]/i);
const key = z.uuid();

export const newSegmentSchema = z.discriminatedUnion("who", [
  z.object({ name, who: z.literal("email"), key }),
  z.object({ name, who: z.literal("whatsapp"), key }),
  z.object({ name, who: z.literal("city"), city: z.string().trim().min(1).max(LIMITS.segmentCityChars), key }),
]);
export type NewSegment = z.output<typeof newSegmentSchema>;
