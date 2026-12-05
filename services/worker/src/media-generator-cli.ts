import type { MediaGeneratorConfig } from "@citeladder/core";
import {
  loadSecret,
  mediaGeneratorConfig,
  putSecret,
  setMediaGenerator,
  type Database,
  type SecretBox,
} from "@citeladder/db";

export type GeneratorStore = { readonly db: Database; readonly box: SecretBox };

const ACTOR = "cli";

function tokenValue(raw: string): string | null {
  const value = raw.replace(/\r?\n$/, "");
  return value.trim() === "" ? null : value;
}

async function seal(store: GeneratorStore, input: { readonly name: string; readonly raw: string }) {
  const value = tokenValue(input.raw);
  if (value === null) return "The credential on stdin is empty.";
  await putSecret(store.db, { box: store.box, name: input.name, value, actor: ACTOR, overwrite: "any" });
  return null;
}

export async function applyMediaGenerator(
  store: GeneratorStore,
  input: { readonly config: MediaGeneratorConfig; readonly token: string | null },
): Promise<string | null> {
  const { config } = input;
  if (config.kind !== "none") {
    if (input.token === null) {
      const stored = await loadSecret(store.db, { box: store.box, name: config.secret_ref });
      if (stored === null) {
        return `No credential is sealed under ${config.secret_ref}: pipe it in with set '<json>' --token-stdin.`;
      }
    } else {
      const failure = await seal(store, { name: config.secret_ref, raw: input.token });
      if (failure !== null) return failure;
    }
  }
  await setMediaGenerator(store.db, config);
  return null;
}

export async function sealGeneratorToken(store: GeneratorStore, raw: string): Promise<string | null> {
  const config = await mediaGeneratorConfig(store.db);
  if (config.kind === "none") return "No generator is set: run set '<json>' --token-stdin first.";
  return seal(store, { name: config.secret_ref, raw });
}
