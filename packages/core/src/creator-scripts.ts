import { z } from "zod";
import { CREATOR_CAMPAIGN_KINDS } from "./creators.ts";
import { clientSlugSchema } from "./domain.ts";
import { LIMITS } from "./limits.ts";

export const CREATOR_SCRIPT_STATES = ["writing", "ready", "failed"] as const;
export type CreatorScriptState = (typeof CREATOR_SCRIPT_STATES)[number];
export const CREATOR_SCRIPT_JOB = "creator_script";

const line = (max: number) => z.string().trim().min(1).max(max);

export const creatorScriptSchema = z
  .object({
    idea: line(LIMITS.creatorScriptLineChars),
    hooks: z.array(line(LIMITS.adHookChars)).min(LIMITS.creatorScriptHooksMin).max(LIMITS.creatorScriptHooksMax),
    scenes: z
      .array(
        z
          .object({
            shot: line(LIMITS.creatorScriptLineChars),
            says: line(LIMITS.creatorScriptLineChars).nullable(),
            on_screen: line(LIMITS.adHookChars).nullable(),
          })
          .strict(),
      )
      .min(LIMITS.creatorScriptScenesMin)
      .max(LIMITS.creatorScriptScenesMax),
    avoid: z.array(line(LIMITS.creatorScriptLineChars)).max(LIMITS.creatorScriptAvoidMax),
  })
  .strict();
export type CreatorScript = z.infer<typeof creatorScriptSchema>;

export const scriptAdSchema = z.object({
  name: z.string().min(1),
  format: z.string().min(1),
  click_rate_percent: z.number().min(0).max(100),
});
export type ScriptAd = z.infer<typeof scriptAdSchema>;

export const scriptFactsSchema = z.object({
  kind: z.enum(CREATOR_CAMPAIGN_KINDS),
  brief: z.string().min(1),
  product: z.object({ title: z.string().min(1), price: z.string().nullable() }).nullable(),
  ads: z.array(scriptAdSchema).max(LIMITS.creatorScriptAds),
});
export type ScriptFacts = z.infer<typeof scriptFactsSchema>;

export function scriptLines(script: CreatorScript): readonly string[] {
  return [
    script.idea,
    ...script.hooks,
    ...script.scenes.flatMap((scene) => [scene.shot, scene.says, scene.on_screen].filter((text) => text !== null)),
    ...script.avoid,
  ];
}

export function scriptText(script: CreatorScript): string {
  const scenes = script.scenes.map((scene, at) =>
    [
      `${at + 1}. ${scene.shot}`,
      ...(scene.says === null ? [] : [`Say: ${scene.says}`]),
      ...(scene.on_screen === null ? [] : [`On screen: ${scene.on_screen}`]),
    ].join("\n"),
  );
  return [
    `Idea\n${script.idea}`,
    `Openings to try\n${script.hooks.map((hook) => `- ${hook}`).join("\n")}`,
    `Scenes\n${scenes.join("\n")}`,
    ...(script.avoid.length === 0 ? [] : [`Avoid\n${script.avoid.map((item) => `- ${item}`).join("\n")}`]),
  ].join("\n\n");
}

export const creatorScriptPayloadSchema = z
  .object({ clientId: clientSlugSchema, campaignId: z.uuid(), requestId: z.uuid() })
  .strict();
export type CreatorScriptPayload = z.infer<typeof creatorScriptPayloadSchema>;
export const creatorScriptResultSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("written") }),
  z.object({ kind: z.literal("failed"), reason: z.string() }),
]);
export type CreatorScriptResult = z.infer<typeof creatorScriptResultSchema>;
