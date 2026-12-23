import { NO_WAIT } from "@citeladder/adapters/kit/testing";
import { createLogger } from "@citeladder/core";
import { describe, expect, it } from "vitest";
import { messagingSourcesFromEnv } from "../engine-sources.ts";
import { executionTargetsFromEnv } from "./targets.ts";

const SCOPE = { clientId: "acme", timeZone: "Asia/Kolkata" };
const settings = {
  fetch,
  logger: createLogger("targets-test", () => undefined),
  retry: NO_WAIT,
  now: () => new Date(),
};
const ENV = {
  META_GRAPH_BASE_URL: "https://graph.test/v27.0",
  META_ACCESS_TOKEN_ACME: "token",
  META_AD_ACCOUNT_ACME: "act_100",
  N8N_BASE_URL: "https://n8n.test",
  N8N_API_KEY: "key",
  N8N_FLOW_CREDENTIALS_ACME: JSON.stringify({ shopify: "1", chatwoot: "2", listmonk: "3", meta: "4" }),
  LISTMONK_BASE_URL: "https://listmonk.test",
  LISTMONK_API_USER: "api",
  LISTMONK_API_TOKEN: "token",
  CHATWOOT_BASE_URL: "https://chatwoot.test",
  CHATWOOT_API_TOKEN: "token",
  CHATWOOT_ACCOUNT_ID_ACME: "7",
};
const MARKER = "private-value";

describe("execution targets", () => {
  it.each([
    { target: "n8n", name: "N8N_FLOW_SETTINGS_ACME", value: `${MARKER} is not JSON` },
    { target: "n8n", name: "N8N_FLOW_SETTINGS_ACME", value: JSON.stringify({ [MARKER]: MARKER }) },
    { target: "n8n", name: "N8N_BASE_URL", value: MARKER },
    { target: "meta", name: "META_AD_ACCOUNT_ACME", value: MARKER },
    { target: "listmonk", name: "LISTMONK_BASE_URL", value: MARKER },
    { target: "chatwoot", name: "CHATWOOT_ACCOUNT_ID_ACME", value: MARKER },
    { target: "chatwoot", name: "CHATWOOT_BASE_URL", value: MARKER },
  ] as const)("breaks only $target when $name is malformed, naming the setting", ({ target, name, value }) => {
    const { [target]: broken, ...others } = executionTargetsFromEnv({ ...ENV, [name]: value }, settings)(SCOPE);
    expect(broken).toMatchObject({ kind: "invalid", reason: expect.stringContaining(name) });
    expect(JSON.stringify(broken)).not.toContain(MARKER);
    expect(Object.values(others).filter((other) => other.kind === "invalid")).toEqual([]);
  });

  it("names the asset store setting that is missing", () => {
    const env = { ...ENV, BACKUP_S3_BUCKET: "assets", ASSET_S3_ACCESS_KEY_ID: MARKER };
    const { adAssets } = executionTargetsFromEnv(env, settings)(SCOPE);
    expect(adAssets).toEqual({
      kind: "invalid",
      reason: "BACKUP_S3_ENDPOINT, ASSET_S3_SECRET_ACCESS_KEY missing or not valid",
    });
  });

  it("tells an engine without settings from a broken one", () => {
    const targets = executionTargetsFromEnv(ENV, settings)(SCOPE);
    expect(targets.n8n.kind).toBe("not_configured");
    expect(targets.amazonAds.kind).toBe("not_configured");
    expect(targets.meta.kind).toBe("ok");
  });
});

describe("messaging sources", () => {
  it("skips an engine with a malformed address and keeps the other", () => {
    const sources = messagingSourcesFromEnv({ ...ENV, LISTMONK_BASE_URL: MARKER }, settings)(SCOPE);
    expect(sources.map((source) => source.channel)).toEqual(["whatsapp"]);
  });
});
