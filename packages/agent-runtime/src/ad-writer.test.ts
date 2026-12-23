import { copyVariantsSchema, LIMITS, scriptText, type ScriptFacts } from "@citeladder/core";
import { describe, expect, it } from "vitest";
import {
  createAdWriter,
  fakeAdWriterScript,
  fakeCopy,
  fakePrompt,
  fakeScript,
  type WriterRunRecord,
} from "./ad-writer.ts";
import { createFakeRuntime, type FakeWriterScriptSource } from "./fake.ts";
import type { RunWriterInput } from "./types.ts";

const SECRET = "test-only-run-token-secret-0123456789abcdef";
const input = {
  clientId: "demo_home_textiles",
  brief: "Cotton quilts that stay cool on hot nights. Answer the worry that quilts are too warm for summer.",
  product: { title: "ZOLA Natural Melange cotton king quilt", price: "₹3,499" },
  competitors: ["Rival Linen Co"],
};

function writerWith(writerScripts: FakeWriterScriptSource) {
  const records: WriterRunRecord[] = [];
  const runtime = createFakeRuntime({ secret: SECRET, scripts: () => undefined, writerScripts });
  const writer = createAdWriter(runtime, {
    onRun: async (record) => {
      records.push(record);
    },
  });
  return { writer, records };
}

const scriptFacts: ScriptFacts = {
  kind: "influencer",
  brief: input.brief,
  product: input.product,
  ads: [{ name: "AC blanket, sleep in the cold", format: "Video", click_rate_percent: 1.86 }],
};

describe("creator script writer", () => {
  const scriptInput = { ...scriptFacts, clientId: input.clientId, competitors: input.competitors };

  it("sends only the brief, product and past ads, and returns openings and scenes", async () => {
    const seen: RunWriterInput[] = [];
    const { writer, records } = writerWith((run) => {
      seen.push(run);
      return fakeAdWriterScript(run);
    });
    const script = await writer.writeScript(scriptInput);
    expect(seen[0]?.input).toEqual(scriptFacts);
    expect(script.hooks).toHaveLength(3);
    expect(scriptText(script)).toContain("Openings to try\n- Cotton quilts that stay cool on hot nights.");
    expect(records[0]).toMatchObject({ task: "creator_script", status: "ok" });
  });

  it("drops an opening that names a competitor and refuses a scene that does", async () => {
    const script = fakeScript(scriptFacts);
    const { writer } = writerWith(() => ({ ...script, hooks: [...script.hooks, "Better than Rival Linen Co"] }));
    expect((await writer.writeScript(scriptInput)).hooks).toEqual(script.hooks);
    expect(script.scenes[0]?.on_screen).toBe("Ad");
    const { writer: naming } = writerWith(() => ({ ...script, idea: "Compare it with Rival Linen Co." }));
    await expect(naming.writeScript(scriptInput)).rejects.toThrow(/names a competitor/);
    const { writer: short } = writerWith(() => ({ ...script, hooks: [] }));
    await expect(short.writeScript(scriptInput)).rejects.toThrow(/script limits/);
  });

  it("refuses an influencer script without an on-screen paid label, which made-to-order content does not need", async () => {
    const script = fakeScript({ ...scriptFacts, kind: "ugc" });
    const { writer } = writerWith(() => script);
    await expect(writer.writeScript(scriptInput)).rejects.toThrow(/paid label/);
    expect(await writer.writeScript({ ...scriptInput, kind: "ugc" })).toEqual(script);
  });
});

describe("ad writer", () => {
  it("writes copy through the agent runtime and records the run", async () => {
    const { writer, records } = writerWith(fakeAdWriterScript);
    const copy = await writer.writeCopy(input);
    expect(copyVariantsSchema.parse(copy)).toEqual(copy);
    expect(copy.primary_text[0]?.text).toBe("Cotton quilts that stay cool on hot nights.");
    expect(copy.headline.map((item) => item.text.length <= LIMITS.rsaHeadlineChars)).toEqual([true, true, true]);
    expect(copy.description[0]?.text).toBe("Now ₹3,499");
    expect(records).toEqual([
      expect.objectContaining({ clientId: input.clientId, task: "ad_copy", status: "ok", error: null }),
    ]);
    expect(records[0]?.tokensIn).toBeGreaterThan(0);
  });

  it("drops variants that name a competitor and fails when too few are left", async () => {
    const named = fakeCopy(input);
    const { writer } = writerWith(() => ({
      ...named,
      headline: [...named.headline, { text: "Softer than Rival Linen Co", note: null }],
    }));
    const copy = await writer.writeCopy(input);
    expect(copy.headline.map((item) => item.text)).not.toContain("Softer than Rival Linen Co");
    const { writer: allNamed } = writerWith(() => ({
      ...named,
      headline: named.headline.map(() => ({ text: "Rival Linen Co, but better", note: null })),
    }));
    await expect(allNamed.writeCopy(input)).rejects.toThrow(/competitor names/);
  });

  it("fails and records the run when the answer does not fit or the budget runs out", async () => {
    const { writer, records } = writerWith(() => ({ primary_text: [] }));
    await expect(writer.writeCopy(input)).rejects.toThrow(/variant limits/);
    const { writer: verbose, records: stopped } = writerWith(() => ({
      prompt: "x".repeat(LIMITS.adWriterTokenBudget * 5),
    }));
    await expect(verbose.writePrompt({ ...input, note: null, medium: "image" })).rejects.toThrow(/budget_stopped/);
    const { writer: silent, records: missing } = writerWith(() => undefined);
    await expect(silent.writeCopy(input)).rejects.toThrow(/failed/);
    expect([records[0]?.status, stopped[0]?.status, missing[0]?.status]).toEqual(["ok", "budget_stopped", "failed"]);
    expect(missing[0]?.error).toMatch(/no fake script/);
  });

  it("notes copy that breaks the brand rules", () => {
    const long = fakeCopy({
      ...input,
      brief: `${"Very long hook ".repeat(12)}end.`,
      product: { title: "Quilt ".repeat(22), price: null },
    });
    expect(long.primary_text[0]?.text).toHaveLength(LIMITS.adHookChars);
    expect(long.primary_text[1]?.note).toMatch(/First line is over 125/);
    expect(fakeCopy({ ...input, product: null }).description[0]?.text).toBe("Order online");
  });

  it("writes a prompt from the product and the marketer's direction", async () => {
    const expected =
      "Product photo of ZOLA Natural Melange cotton king quilt in a bright, lived-in Indian home, natural light, no text. Morning light on a balcony.";
    expect(fakePrompt({ ...input, note: "Morning light on a balcony." })).toBe(expected);
    const { writer, records } = writerWith(fakeAdWriterScript);
    expect(await writer.writePrompt({ ...input, note: "Morning light on a balcony.", medium: "image" })).toBe(expected);
    expect(records[0]?.task).toBe("ad_prompt");
  });

  it("tells the model the prompt length limit in the rules and the answer schema", async () => {
    const runtime = createFakeRuntime({ secret: SECRET, scripts: () => undefined, writerScripts: fakeAdWriterScript });
    const seen: RunWriterInput[] = [];
    const writer = createAdWriter(
      {
        ...runtime,
        runWriter: (writerInput) => {
          seen.push(writerInput);
          return runtime.runWriter(writerInput);
        },
      },
      { onRun: async () => undefined },
    );
    await writer.writePrompt({ ...input, note: null, medium: "image" });
    expect(seen[0]?.instructions).toContain(`refused above ${LIMITS.adPromptChars}`);
    expect(seen[0]?.outputSchema).toMatchObject({
      properties: { prompt: { maxLength: LIMITS.adPromptChars } },
    });
  });

  it("counts the prompt limit in characters, as the answer schema does", async () => {
    const wide = "🛏".repeat(LIMITS.adPromptChars);
    const { writer } = writerWith(() => ({ prompt: wide }));
    expect(await writer.writePrompt({ ...input, note: null, medium: "image" })).toBe(wide);
    const { writer: over } = writerWith(() => ({ prompt: `${wide}x` }));
    await expect(over.writePrompt({ ...input, note: null, medium: "image" })).rejects.toThrow(/did not fit/);
  });
});
