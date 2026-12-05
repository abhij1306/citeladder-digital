import Anthropic from "@anthropic-ai/sdk";
import {
  COPY_FIELDS,
  copyNote,
  copyVariantsSchema,
  LIMITS,
  namesCompetitor,
  type CopyField,
  type CopyVariants,
} from "@citeladder/core";
import { z } from "zod";
import { chooseRuntime } from "./create.ts";
import { DEFAULT_AGENT_MODEL } from "./managed.ts";

export type AdWriterInput = {
  readonly brief: string;
  readonly product: { readonly title: string; readonly price: string | null } | null;
  readonly competitors: readonly string[];
};

export type AdWriter = {
  readonly kind: "fake" | "claude";
  readonly writeCopy: (input: AdWriterInput) => Promise<CopyVariants>;
  readonly writePrompt: (input: AdWriterInput & { readonly note: string | null }) => Promise<string>;
};

export class AdWriterError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AdWriterError";
  }
}

function firstSentence(text: string, max: number): string {
  const sentence = (/^[^.!?\n]+[.!?]?/.exec(text.trim())?.[0] ?? text).trim();
  return sentence.length <= max ? sentence : `${sentence.slice(0, max - 1).trimEnd()}.`;
}

function shortName(title: string, max: number): string {
  const words = title.split(/\s+/);
  const fit = words.reduce((name, word) => {
    const next = name === "" ? word : `${name} ${word}`;
    return next.length <= max ? next : name;
  }, "");
  return fit === "" ? title.slice(0, max) : fit;
}

function noted(field: CopyField, texts: readonly string[]) {
  return texts.map((text) => ({ text, note: copyNote(field, text) }));
}

export function fakeCopy(input: AdWriterInput): CopyVariants {
  const title = input.product?.title ?? "Our range";
  const name = shortName(title, LIMITS.rsaHeadlineChars);
  const hook = firstSentence(input.brief, LIMITS.adHookChars);
  const price = input.product?.price ?? null;
  const offer = price === null ? "" : ` at ${price}`;
  const named = shortName(title, LIMITS.adHookChars);
  return {
    primary_text: noted("primary_text", [
      hook,
      `${named}${offer}.\nSee sizes and colours on our site.`,
      `Ready for a change at home?\n${hook}`,
    ]),
    headline: noted("headline", [name, "Shop the range", "Made for your home"]),
    description: noted("description", [
      price === null ? "Order online" : `Now ${price}`,
      "See sizes and colours",
      "Easy to order online",
    ]),
  };
}

export function fakePrompt(input: AdWriterInput & { readonly note: string | null }): string {
  const subject = input.product?.title ?? "home textiles";
  const direction = input.note === null ? "" : ` ${input.note}`;
  return `Product photo of ${subject} in a bright, lived-in Indian home, natural light, no text.${direction}`.slice(
    0,
    LIMITS.adPromptChars,
  );
}

function withoutCompetitors(copy: CopyVariants, competitors: readonly string[]): CopyVariants {
  const kept = Object.fromEntries(
    COPY_FIELDS.map((field) => [field, copy[field].filter((item) => !namesCompetitor(item.text, competitors))]),
  );
  const parsed = copyVariantsSchema.safeParse(kept);
  if (!parsed.success) throw new AdWriterError("too few copy variants left after removing competitor names");
  return parsed.data;
}

const COPY_RULES = [
  "You write Meta ad copy for an Indian D2C brand, in the brand's plain tone, in sentence case.",
  `Write ${LIMITS.adCopyVariantsMin} to ${LIMITS.adCopyVariantsMax} variants each of primary_text (first line under ${LIMITS.adHookChars} characters), headline (under ${LIMITS.rsaHeadlineChars} characters) and description (under ${LIMITS.rsaDescriptionChars} characters).`,
  "Make no claim the brief and product facts do not support. Name no competitor. Use a price or offer only when the product facts give it.",
  "No emoji, no exclamation marks, no em dashes.",
  "For each variant add a short note when it breaks a rule of the brief (first line too long, offer missing, objection not answered), else null.",
].join("\n");

const variantJson = {
  type: "array",
  items: {
    type: "object",
    properties: { text: { type: "string" }, note: { type: ["string", "null"] } },
    required: ["text", "note"],
    additionalProperties: false,
  },
};
const COPY_SCHEMA = {
  type: "object",
  properties: Object.fromEntries(COPY_FIELDS.map((field) => [field, variantJson])),
  required: [...COPY_FIELDS],
  additionalProperties: false,
};
const PROMPT_SCHEMA = {
  type: "object",
  properties: { prompt: { type: "string" } },
  required: ["prompt"],
  additionalProperties: false,
};
const promptSchema = z.object({ prompt: z.string().trim().min(1).max(LIMITS.adPromptChars) });

const MAX_TOKENS = 4_000;

function claudeWriter(client: Anthropic, model: string): AdWriter {
  const ask = async (system: string, input: unknown, schema: Record<string, unknown>): Promise<unknown> => {
    const message = await client.messages.create({
      model,
      max_tokens: MAX_TOKENS,
      system,
      messages: [{ role: "user", content: JSON.stringify(input) }],
      output_config: { format: { type: "json_schema", schema } },
    });
    const text = message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
    try {
      return JSON.parse(text);
    } catch {
      throw new AdWriterError("the copy answer was not JSON");
    }
  };
  return {
    kind: "claude",
    writeCopy: async (input) => {
      const raw = await ask(COPY_RULES, { brief: input.brief, product: input.product }, COPY_SCHEMA);
      const parsed = copyVariantsSchema.safeParse(raw);
      if (!parsed.success) throw new AdWriterError("the copy answer did not fit the variant limits");
      return withoutCompetitors(parsed.data, input.competitors);
    },
    writePrompt: async (input) => {
      const raw = await ask(
        "Write one image generation prompt for a Meta ad from the brief and product facts. Describe the scene, light and product. No real people's faces or likeness, no brands or logos, no copyrighted characters, no text in the image.",
        { brief: input.brief, product: input.product, direction: input.note },
        PROMPT_SCHEMA,
      );
      const parsed = promptSchema.safeParse(raw);
      if (!parsed.success) throw new AdWriterError("the prompt answer did not fit");
      return parsed.data.prompt;
    },
  };
}

const writerEnvSchema = z.object({
  AGENT_RUNTIME: z.preprocess(
    (value) => (typeof value === "string" && value.trim() !== "" ? value.trim() : undefined),
    z.enum(["managed", "sdk", "fake"]).optional(),
  ),
  ANTHROPIC_API_KEY: z.preprocess(
    (value) => (typeof value === "string" && value.trim() !== "" ? value.trim() : undefined),
    z.string().optional(),
  ),
  AGENT_MODEL: z.preprocess(
    (value) => (typeof value === "string" && value.trim() !== "" ? value.trim() : undefined),
    z.string().default(DEFAULT_AGENT_MODEL),
  ),
});

export function createAdWriter(env: Readonly<Record<string, string | undefined>>): AdWriter {
  const parsed = writerEnvSchema.parse(env);
  const choice = chooseRuntime({
    ...(parsed.AGENT_RUNTIME === undefined ? {} : { AGENT_RUNTIME: parsed.AGENT_RUNTIME }),
    ANTHROPIC_API_KEY: parsed.ANTHROPIC_API_KEY,
  });
  if (choice === "fake") {
    return {
      kind: "fake",
      writeCopy: async (input) => withoutCompetitors(fakeCopy(input), input.competitors),
      writePrompt: async (input) => fakePrompt(input),
    };
  }
  return claudeWriter(new Anthropic({ apiKey: parsed.ANTHROPIC_API_KEY ?? null }), parsed.AGENT_MODEL);
}
