import { text } from "node:stream/consumers";
import { mediaGeneratorSchema } from "@citeladder/core";
import { connect, mediaGeneratorConfig, setMediaGenerator } from "@citeladder/db";
import { z } from "zod";
import { applyMediaGenerator, sealGeneratorToken, type GeneratorStore } from "../media-generator-cli.ts";
import { boxFromEnv } from "../secret-env.ts";

const USAGE =
  "usage: media-generator.ts show | off | set '<json>' [--token-stdin] | token (the generator credential on stdin)";
const NO_KEY = "APP_ENCRYPTION_KEY is not set: run this in the worker container";
const databaseUrl = z.url({ protocol: /^postgres(ql)?$/ }).parse(process.env["DATABASE_URL"]);
const args = process.argv.slice(2);
const connection = connect(databaseUrl);

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

function sealedStore(): GeneratorStore | null {
  const box = boxFromEnv(process.env);
  return box === null ? null : { db: connection.db, box };
}

async function set(json: string | undefined, flag: string | undefined): Promise<string | null> {
  if (flag !== undefined && flag !== "--token-stdin") return USAGE;
  const parsed = mediaGeneratorSchema.safeParse(parseJson(json ?? "null"));
  if (!parsed.success) return z.prettifyError(parsed.error);
  const config = parsed.data;
  if (config.kind === "none") {
    if (flag !== undefined) return USAGE;
    await setMediaGenerator(connection.db, config);
    return null;
  }
  const store = sealedStore();
  if (store === null) return NO_KEY;
  return applyMediaGenerator(store, { config, token: flag === undefined ? null : await text(process.stdin) });
}

async function run(): Promise<string | null> {
  const [command, json, flag, ...extra] = args;
  if (extra.length > 0) return USAGE;
  switch (command) {
    case "show":
      return json === undefined ? null : USAGE;
    case "off":
      if (json !== undefined) return USAGE;
      await setMediaGenerator(connection.db, { kind: "none" });
      return null;
    case "set":
      return set(json, flag);
    case "token": {
      if (json !== undefined) return USAGE;
      const store = sealedStore();
      return store === null ? NO_KEY : sealGeneratorToken(store, await text(process.stdin));
    }
    default:
      return USAGE;
  }
}

const failure = await run();
if (failure === null) {
  process.stdout.write(`${JSON.stringify(await mediaGeneratorConfig(connection.db))}\n`);
} else {
  process.stderr.write(`${failure}\n`);
}
await connection.close();
process.exit(failure === null ? 0 : 2);
