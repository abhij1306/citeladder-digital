import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import {
  COMPETITOR_AD_ANGLES,
  competitorAdTagsSchema,
  LIMITS,
  type CompetitorAdAngle,
  type CompetitorAdTags,
} from "@citeladder/core";
import { z } from "zod";
import { chooseRuntime, runtimeEnvSchema } from "./create.ts";

export type AdTagInput = { readonly copyText: string; readonly format: string | null };
export type AdTagger = {
  readonly kind: "claude" | "rules";
  readonly tag: (ad: AdTagInput) => Promise<CompetitorAdTags>;
};

const modelTagsSchema = z.object({
  angles: z.array(z.enum(COMPETITOR_AD_ANGLES)),
  offer: z.string().nullable(),
  product_category: z.string().nullable(),
  hook: z.string().nullable(),
});

const TAG_INSTRUCTIONS = [
  "You tag one competitor ad for a marketing team.",
  `angles: every angle the ad leads with, from ${COMPETITOR_AD_ANGLES.join(", ")}.`,
  "offer: the price or promotion exactly as stated, or null. product_category: what is sold, in two to four plain words.",
  "hook: the first line (or the first 3 seconds of a video) in at most twelve words. Use null when the ad does not say.",
].join("\n");

function clipped(text: string | null): string | null {
  const flat = text?.replaceAll(/\s+/g, " ").trim() ?? "";
  return flat === "" ? null : flat.slice(0, LIMITS.competitorAdTagChars).trim();
}

function finish(tags: z.infer<typeof modelTagsSchema>): CompetitorAdTags {
  return competitorAdTagsSchema.parse({
    angles: COMPETITOR_AD_ANGLES.filter((angle) => tags.angles.includes(angle)),
    offer: clipped(tags.offer),
    product_category: clipped(tags.product_category),
    hook: clipped(tags.hook),
  });
}

const ANGLE_WORDS: readonly (readonly [CompetitorAdAngle, RegExp])[] = [
  ["price", /\b(\d+\s?%\s?off|sale|free|price|cost|less|(from|for|buy) \d)\b/i],
  ["quality", /\b(woven|cotton|percale|sateen|thread count|organic|lasts?|soft|crisp|hand-loomed|feel)\b/i],
  ["gifting", /\b(gift|gifts|gifting|wrapped)\b/i],
  ["festival", /\b(diwali|christmas|rakhi|navratri|holi|eid|festive|festival)\b/i],
  ["social_proof", /\b(rated|reviews?|stars|loved by|homes|verified buyers|customers)\b/i],
  ["problem_solution", /(\?|\b(never|no more|too hot|cold|slip|stay cool)\b)/i],
];

const PERCENT_OFF = /\b(flat )?\d+\s?% off[^.,:]*/i;
const BUY_GET = /\bbuy \d get \d free\b/i;
const FREE_THING = /\bfree [a-z ]+?(?=[.,:]|$)/im;

function offerIn(copyText: string): string | null {
  return (PERCENT_OFF.exec(copyText) ?? BUY_GET.exec(copyText) ?? FREE_THING.exec(copyText))?.[0] ?? null;
}

export const rulesTagger: AdTagger = {
  kind: "rules",
  tag: ({ copyText }) =>
    Promise.resolve(
      finish({
        angles: ANGLE_WORDS.flatMap(([angle, words]) => (words.test(copyText) ? [angle] : [])),
        offer: offerIn(copyText),
        product_category: null,
        hook: copyText.split(/(?<=[.!?:])\s|\n/)[0] ?? null,
      }),
    ),
};

export function claudeTagger(client: Anthropic, model: string): AdTagger {
  return {
    kind: "claude",
    tag: async (ad) => {
      const response = await client.messages.parse({
        model,
        max_tokens: 1_024,
        output_config: { effort: "low", format: zodOutputFormat(modelTagsSchema) },
        system: TAG_INSTRUCTIONS,
        messages: [{ role: "user", content: `Format: ${ad.format ?? "unknown"}\nCopy:\n${ad.copyText}` }],
      });
      if (response.parsed_output === null)
        throw new Error(`ad tagging stopped: ${response.stop_reason ?? "no output"}`);
      return finish(response.parsed_output);
    },
  };
}

export function adTaggerFromEnv(rawEnv: Readonly<Record<string, string | undefined>>): AdTagger {
  const env = runtimeEnvSchema.parse(rawEnv);
  return chooseRuntime(env) === "fake"
    ? rulesTagger
    : claudeTagger(new Anthropic({ apiKey: env.ANTHROPIC_API_KEY ?? null }), env.AGENT_MODEL);
}
