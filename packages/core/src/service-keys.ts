import { z } from "zod";
import { LIMITS } from "./limits.ts";

export const SERVICE_KEYS = ["searchapi"] as const;
export type ServiceKey = (typeof SERVICE_KEYS)[number];

export const SERVICE_KEY_SECRET: Readonly<Record<ServiceKey, string>> = { searchapi: "SEARCHAPI_API_KEY" };

export function isServiceKeySecret(name: string): boolean {
  return Object.values(SERVICE_KEY_SECRET).includes(name);
}

export const serviceKeyValue = z
  .string()
  .trim()
  .min(LIMITS.serviceKeyMinChars)
  .max(LIMITS.secretValueBytes)
  .regex(/^[\x21-\x7e]+$/);
export const newServiceKeySchema = z.strictObject({ key: serviceKeyValue });
