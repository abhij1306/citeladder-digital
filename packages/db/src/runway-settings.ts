import {
  mediaGeneratorSchema,
  RUNWAY_ENDPOINT,
  RUNWAY_SECRET,
  rupeesToPaise,
  type RunwaySettings,
} from "@citeladder/core";
import { lockMediaGenerator, mediaGeneratorConfig, setMediaGenerator } from "./ad-drafts.ts";
import type { Database } from "./connection.ts";
import { auditLog } from "./schema.ts";
import type { SecretSealer } from "./sealing.ts";
import { deleteSecret, putSecret, secretStored } from "./secrets.ts";

export type SaveRunway = {
  readonly box: SecretSealer;
  readonly settings: RunwaySettings;
  readonly actor: string;
};

export function saveRunway(db: Database, { box, settings, actor }: SaveRunway): Promise<"saved" | "no_key"> {
  return db.transaction(async (tx) => {
    await lockMediaGenerator(tx);
    const before = await mediaGeneratorConfig(tx);
    if (settings.key === "") {
      const stored = await secretStored(tx, RUNWAY_SECRET);
      if (before.kind !== "runway" || before.secret_ref !== RUNWAY_SECRET || !stored) return "no_key";
    } else {
      await putSecret(tx, { box, name: RUNWAY_SECRET, value: settings.key, actor, overwrite: "any" });
    }
    const caps = {
      monthly_count_cap: settings.videos_per_month,
      monthly_paise_cap: rupeesToPaise(settings.rupees_per_month),
      cost_per_generation_paise: rupeesToPaise(settings.rupees_per_video),
    };
    const { model, seconds } = settings;
    const endpoint = before.kind === "runway" ? before.endpoint : RUNWAY_ENDPOINT;
    await setMediaGenerator(
      tx,
      mediaGeneratorSchema.parse({ kind: "runway", endpoint, model, seconds, secret_ref: RUNWAY_SECRET, ...caps }),
    );
    await tx.insert(auditLog).values({
      actor,
      verb: "media_generator.set",
      target: "media_generator:runway",
      payload: { model, seconds, ...caps },
    });
    return "saved";
  });
}

export function turnOffRunway(db: Database, actor: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    await lockMediaGenerator(tx);
    if ((await mediaGeneratorConfig(tx)).kind !== "runway") return false;
    await setMediaGenerator(tx, { kind: "none" });
    await deleteSecret(tx, { name: RUNWAY_SECRET, actor });
    await tx.insert(auditLog).values({ actor, verb: "media_generator.off", target: "media_generator:runway" });
    return true;
  });
}
