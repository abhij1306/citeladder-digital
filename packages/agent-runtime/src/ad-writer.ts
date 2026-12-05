import { randomUUID } from "node:crypto";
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
import {
  errorMessage,
  type AgentRuntime,
  type RunResult,
  type RunWriterInput,
  type WriterRunResult,
  type WriterTask,
} from "./types.ts";

export type AdFacts = {
  readonly brief: string;
  readonly product: { readonly title: string; readonly price: string | null } | null;
};

export type AdWriterInput = AdFacts & {
  readonly clientId: string;
  readonly competitors: readonly string[];
};

export type WriterRunRecord = Pick<
  RunResult,
  "status" | "tokensIn" | "tokensOut" | "costUsdMicros" | "transcriptRef"
> & {
  readonly clientId: string;
  readonly runId: string;
  readonly task: WriterTask;
  readonly error: string | null;
};

export type AdWriter = {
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

export function fakeCopy(input: AdFacts): CopyVariants {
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

export function fakePrompt(input: AdFacts & { readonly note: string | null }): string {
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

const PROMPT_RULES = [
  "Write one image generation prompt for a Meta ad from the brief and product facts. Describe the scene, light and product. No real people's faces or likeness, no brands or logos, no copyrighted characters, no text in the image.",
  `Keep the prompt under ${LIMITS.adPromptChars - LIMITS.adPromptChars / 5} characters; it is refused above ${LIMITS.adPromptChars}.`,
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
  properties: { prompt: { type: "string", maxLength: LIMITS.adPromptChars } },
  required: ["prompt"],
  additionalProperties: false,
};
const promptSchema = z.object({
  prompt: z
    .string()
    .trim()
    .min(1)
    .refine((text) => Array.from(text).length <= LIMITS.adPromptChars),
});

const writerFactsSchema = z.object({
  brief: z.string(),
  product: z.object({ title: z.string(), price: z.string().nullable() }).nullable(),
  direction: z.string().nullable().default(null),
});

export function fakeAdWriterScript(input: RunWriterInput): unknown {
  const facts = writerFactsSchema.parse(input.input);
  switch (input.task) {
    case "ad_copy":
      return fakeCopy(facts);
    case "ad_prompt":
      return { prompt: fakePrompt({ ...facts, note: facts.direction }) };
    default: {
      const unreachable: never = input.task;
      return unreachable;
    }
  }
}

export type AdWriterOptions = {
  readonly onRun?: (record: WriterRunRecord) => Promise<void>;
};

async function runOrFail(runtime: AgentRuntime, input: RunWriterInput): Promise<WriterRunResult> {
  try {
    return await runtime.runWriter(input);
  } catch (error) {
    return {
      status: "failed",
      error: errorMessage(error),
      tokensIn: 0,
      tokensOut: 0,
      costUsdMicros: 0,
      transcriptRef: `failed:${input.runId}`,
      output: null,
    };
  }
}

export function createAdWriter(runtime: AgentRuntime, options: AdWriterOptions = {}): AdWriter {
  const run = async (job: {
    readonly clientId: string;
    readonly task: WriterTask;
    readonly instructions: string;
    readonly input: Record<string, unknown>;
    readonly outputSchema: Record<string, unknown>;
  }): Promise<unknown> => {
    const runId = randomUUID();
    const result = await runOrFail(runtime, {
      ...job,
      runId,
      tokenBudget: LIMITS.adWriterTokenBudget,
      maxRunSeconds: LIMITS.adWriterRunSeconds,
    });
    await options.onRun?.({
      clientId: job.clientId,
      runId,
      task: job.task,
      status: result.status,
      tokensIn: result.tokensIn,
      tokensOut: result.tokensOut,
      costUsdMicros: result.costUsdMicros,
      transcriptRef: result.transcriptRef,
      error: result.status === "failed" ? result.error : null,
    });
    if (result.status !== "ok") throw new AdWriterError(`the ${job.task} run ended ${result.status}`);
    return result.output;
  };
  return {
    writeCopy: async (input) => {
      const raw = await run({
        clientId: input.clientId,
        task: "ad_copy",
        instructions: COPY_RULES,
        input: { brief: input.brief, product: input.product },
        outputSchema: COPY_SCHEMA,
      });
      const parsed = copyVariantsSchema.safeParse(raw);
      if (!parsed.success) throw new AdWriterError("the copy answer did not fit the variant limits");
      return withoutCompetitors(parsed.data, input.competitors);
    },
    writePrompt: async (input) => {
      const raw = await run({
        clientId: input.clientId,
        task: "ad_prompt",
        instructions: PROMPT_RULES,
        input: { brief: input.brief, product: input.product, direction: input.note },
        outputSchema: PROMPT_SCHEMA,
      });
      const parsed = promptSchema.safeParse(raw);
      if (!parsed.success) throw new AdWriterError("the prompt answer did not fit");
      return parsed.data.prompt;
    },
  };
}
