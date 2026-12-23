import { describe, expect, it } from "vitest";
import { withServiceKeys } from "./service-keys.ts";

describe("service keys saved in the Console", () => {
  it("win over the environment, which still works when none is saved", () => {
    const env = { SEARCHAPI_API_KEY: "from-env", OTHER: "kept" };
    expect(withServiceKeys(env, { SEARCHAPI_API_KEY: "from-console", META_ACCESS_TOKEN_ACME: "x" })).toEqual({
      SEARCHAPI_API_KEY: "from-console",
      OTHER: "kept",
    });
    expect(withServiceKeys(env, {})).toEqual(env);
  });
});
