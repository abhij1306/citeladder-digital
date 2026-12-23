import { AdWriterError, type AdWriter } from "@citeladder/agent-runtime";
import { localDate, type CreatorScriptPayload, type CreatorScriptResult, type Logger } from "@citeladder/core";
import {
  activeClientById,
  competitorNames,
  creatorScriptFacts,
  failCreatorScript,
  saveCreatorScript,
  type Database,
} from "@citeladder/db";

export type ScriptJobDeps = {
  readonly db: Database;
  readonly writer: Pick<AdWriter, "writeScript">;
  readonly logger: Logger;
  readonly now: () => Date;
};

async function failed(db: Database, payload: CreatorScriptPayload, reason: string): Promise<CreatorScriptResult> {
  await failCreatorScript(db, { ...payload, reason });
  return { kind: "failed", reason };
}

export async function runCreatorScript(
  deps: ScriptJobDeps,
  payload: CreatorScriptPayload,
): Promise<CreatorScriptResult> {
  const { db } = deps;
  try {
    const client = await activeClientById(db, payload.clientId);
    if (client === undefined) return await failed(db, payload, "The client is no longer active.");
    const [facts, competitors] = await Promise.all([
      creatorScriptFacts(db, { ...payload, today: localDate(deps.now(), client.timezone) }),
      competitorNames(db, payload.clientId),
    ]);
    if (facts === null) return await failed(db, payload, "The campaign no longer exists.");
    const script = await deps.writer.writeScript({ ...facts, clientId: payload.clientId, competitors });
    await saveCreatorScript(db, { ...payload, script, basis: facts });
    return { kind: "written" };
  } catch (error) {
    deps.logger.warn("creator script not written", {
      client: payload.clientId,
      campaign: payload.campaignId,
      error: error instanceof Error ? error.message : String(error),
    });
    return failed(
      db,
      payload,
      error instanceof AdWriterError
        ? "AI did not return a usable script. Try again."
        : "The script could not be written. Try again in a minute.",
    );
  }
}
