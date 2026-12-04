import { createLogger } from "@citeladder/core";
import { connect, INSTALL_ACTOR, putSecret, secretAges, type Database, type SecretBox } from "@citeladder/db";
import { text } from "node:stream/consumers";
import { z } from "zod";
import { configFromEnv } from "../config.ts";
import { boxFromEnv, importLines, STORED_SECRET_PATTERN } from "../secret-env.ts";

const ACTOR = "cli";
const usage = "usage: secrets.ts put <NAME> (value on stdin) | import (NAME=value lines on stdin) | list";
const nameSchema = z.string().regex(STORED_SECRET_PATTERN, "not a platform or engine token name");

type Command =
  { readonly kind: "put"; readonly name: string } | { readonly kind: "import" } | { readonly kind: "list" };

function parseCommand(args: readonly string[]): Command {
  const [verb, name] = args;
  if (verb === "put" && name !== undefined && args.length === 2) return { kind: "put", name: nameSchema.parse(name) };
  if (verb === "import" && args.length === 1) return { kind: "import" };
  if (verb === "list" && args.length === 1) return { kind: "list" };
  throw new Error(usage);
}

async function run(db: Database, input: { readonly command: Command; readonly box: SecretBox }) {
  const { command, box } = input;
  switch (command.kind) {
    case "put": {
      const value = (await text(process.stdin)).replace(/\r?\n$/, "");
      const outcome = await putSecret(db, { box, name: command.name, value, actor: ACTOR, overwrite: "any" });
      return [`${command.name} ${outcome}`];
    }
    case "import": {
      const lines = importLines(await text(process.stdin));
      const outcomes = await Promise.all(
        lines.map(([name, value]) =>
          putSecret(db, { box, name, value, actor: INSTALL_ACTOR, overwrite: "imported_only" }),
        ),
      );
      return lines.map(([name], index) => `${name} ${outcomes[index] ?? "skipped"}`);
    }
    case "list": {
      const ages = await secretAges(db, new Date());
      return ages.map(
        (age) => `${age.name} updated ${age.updatedAt.toISOString().slice(0, 10)}${age.rotationDue ? " rotate" : ""}`,
      );
    }
    default: {
      const unreachable: never = command;
      return unreachable;
    }
  }
}

const log = createLogger("secrets");

async function main(): Promise<void> {
  const command = parseCommand(process.argv.slice(2));
  const box = boxFromEnv(process.env);
  if (box === null) throw new Error("APP_ENCRYPTION_KEY is not set");
  const { db, close } = connect(configFromEnv(process.env).databaseUrl);
  try {
    const lines = await run(db, { command, box });
    process.stdout.write(lines.map((line) => `${line}\n`).join(""));
  } finally {
    await close();
  }
}

try {
  await main();
} catch (error) {
  log.error("secrets command failed", { error: error instanceof Error ? error.message : String(error) });
  process.exitCode = 1;
}
