import { copyVariantsSchema, LIMITS } from "@citeladder/core";
import { describe, expect, it } from "vitest";
import { createAdWriter, fakeCopy, fakePrompt } from "./ad-writer.ts";

const input = {
  brief: "Cotton quilts that stay cool on hot nights. Answer the worry that quilts are too warm for summer.",
  product: { title: "ZOLA Natural Melange cotton king quilt", price: "₹3,499" },
  competitors: ["Rival Linen Co"],
};

describe("ad writer", () => {
  it("uses the fake writer without an API key", async () => {
    const writer = createAdWriter({ AGENT_RUNTIME: "" });
    expect(writer.kind).toBe("fake");
    const copy = await writer.writeCopy(input);
    expect(copyVariantsSchema.parse(copy)).toEqual(copy);
    expect(copy.primary_text[0]?.text).toBe("Cotton quilts that stay cool on hot nights.");
    expect(copy.headline.map((item) => item.text.length <= LIMITS.rsaHeadlineChars)).toEqual([true, true, true]);
    expect(copy.description[0]?.text).toBe("Now ₹3,499");
  });

  it("chooses Claude when a key is set and refuses an unbuilt runtime", () => {
    expect(createAdWriter({ ANTHROPIC_API_KEY: "sk-test" }).kind).toBe("claude");
    expect(() => createAdWriter({ AGENT_RUNTIME: "sdk" })).toThrow(/not built/);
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

  it("writes a prompt from the product and the marketer's direction", () => {
    expect(fakePrompt({ ...input, note: "Morning light on a balcony." })).toBe(
      "Product photo of ZOLA Natural Melange cotton king quilt in a bright, lived-in Indian home, natural light, no text. Morning light on a balcony.",
    );
  });
});
