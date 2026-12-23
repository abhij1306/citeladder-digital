import { publicSealingKey, secretBox } from "@citeladder/db";
import { describe, expect, it } from "vitest";
import { secretStore } from "./secret-entry";

const KEY = "test-only-app-encryption-key-0123456789";

describe("saving a credential from the Console", () => {
  it("seals with the public key alone, and the worker's key opens the value", () => {
    const store = secretStore({ SECRETS_PUBLIC_KEY: publicSealingKey(KEY) });
    if (store.kind === "denied") throw new Error("expected a store");
    expect(store.box).not.toHaveProperty("open");
    const sealed = store.box.seal("META_ACCESS_TOKEN_DEMO", "a-token");
    expect(secretBox(KEY).open("META_ACCESS_TOKEN_DEMO", sealed)).toBe("a-token");
  });

  it.each([{}, { SECRETS_PUBLIC_KEY: "" }, { SECRETS_PUBLIC_KEY: "cut-off" }, { APP_ENCRYPTION_KEY: KEY }])(
    "saves nothing and names the fix without a usable public key (%o)",
    async (env) => {
      const store = secretStore(env);
      if (store.kind === "ready") throw new Error("expected a refusal");
      expect(store.response.status).toBe(503);
      expect(JSON.stringify(await store.response.json())).toContain("Run deploy/upgrade.sh");
    },
  );
});
