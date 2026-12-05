import { mediaGeneratorSchema } from "@citeladder/core";
import { connect, mediaGeneratorConfig, setMediaGenerator } from "@citeladder/db";
import { z } from "zod";

const USAGE = "usage: media-generator.ts show | off | set '<json>'";
const databaseUrl = z.url({ protocol: /^postgres(ql)?$/ }).parse(process.env["DATABASE_URL"]);
const [command, json, ...extra] = process.argv.slice(2);
const connection = connect(databaseUrl);

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

async function run(): Promise<number> {
  if (extra.length > 0) return fail(USAGE);
  switch (command) {
    case "show":
      break;
    case "off":
      await setMediaGenerator(connection.db, { kind: "none" });
      break;
    case "set": {
      const parsed = mediaGeneratorSchema.safeParse(parseJson(json ?? "null"));
      if (!parsed.success) return fail(z.prettifyError(parsed.error));
      await setMediaGenerator(connection.db, parsed.data);
      break;
    }
    default:
      return fail(USAGE);
  }
  process.stdout.write(`${JSON.stringify(await mediaGeneratorConfig(connection.db))}\n`);
  return 0;
}

function fail(message: string): number {
  process.stderr.write(`${message}\n`);
  return 2;
}

const code = await run();
await connection.close();
process.exit(code);
