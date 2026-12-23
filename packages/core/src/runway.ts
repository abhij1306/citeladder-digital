import { z } from "zod";
import { LIMITS } from "./limits.ts";
import { serviceKeyValue } from "./service-keys.ts";

export const RUNWAY_ENDPOINT = "https://api.dev.runwayml.com";
export const RUNWAY_RATIO = "720:1280";
export const RUNWAY_MODEL_NAMES = [
  "gen4.5",
  "gemini_omni_flash_1.2",
  "kling3.0_standard",
  "seedance2_mini",
  "seedance2_fast",
  "veo3.1_fast",
] as const;
export type RunwayModel = (typeof RUNWAY_MODEL_NAMES)[number];

const between = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, at) => from + at);

export const RUNWAY_SECONDS: Readonly<Record<RunwayModel, readonly number[]>> = {
  "gen4.5": between(2, 10),
  "gemini_omni_flash_1.2": between(3, 15),
  "kling3.0_standard": between(3, 15),
  seedance2_mini: between(4, 15),
  seedance2_fast: between(4, 15),
  "veo3.1_fast": [4, 6, 8],
};

export const RUNWAY_SECRET = "MEDIA_GENERATOR_API_KEY";

export function runwaySecondsText(model: RunwayModel): string {
  const seconds = RUNWAY_SECONDS[model];
  const last = seconds.at(-1) ?? 0;
  const first = seconds[0] ?? 0;
  return seconds.length === last - first + 1 ? `${first} to ${last}` : seconds.join(", ");
}

const whole = (max: number) => z.coerce.number().int().min(1).max(max);

export const runwaySettingsSchema = z
  .strictObject({
    key: z.union([z.literal(""), serviceKeyValue]),
    model: z.enum(RUNWAY_MODEL_NAMES),
    seconds: whole(LIMITS.videoSecondsMax),
    rupees_per_video: whole(LIMITS.videoRupeesMax),
    videos_per_month: whole(LIMITS.videosPerMonthMax),
    rupees_per_month: whole(LIMITS.videoRupeesPerMonthMax),
  })
  .refine((settings) => RUNWAY_SECONDS[settings.model].includes(settings.seconds), { path: ["seconds"] })
  .refine((settings) => settings.rupees_per_video <= settings.rupees_per_month, { path: ["rupees_per_month"] });
export type RunwaySettings = z.infer<typeof runwaySettingsSchema>;
