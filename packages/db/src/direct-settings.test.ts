import { describe, expect, it } from "vitest";
import { withDirectAccounts, type DirectAccount } from "./direct-settings.ts";

const META: DirectAccount = {
  clientId: "acme",
  source: "facebook_marketing",
  account: "act_200",
  settings: { clientId: null, managerId: null, pageId: null },
  passed: true,
};
const secrets = { META_ACCESS_TOKEN_ACME: "token" };
const page = (env: Record<string, string>, row = META) =>
  withDirectAccounts(env, { accounts: [row], secrets })["META_PAGE_ID_ACME"];

describe("the page of a Meta account connected in the Console", () => {
  it("comes from the form, or from the server only for the same account", () => {
    expect(page({ META_AD_ACCOUNT_ACME: "200", META_PAGE_ID_ACME: "9" })).toBe("9");
    expect(page({ META_AD_ACCOUNT_ACME: "act_1", META_PAGE_ID_ACME: "9" })).toBe("");
    expect(page({ META_PAGE_ID_ACME: "9" })).toBe("");
    const entered = { ...META, settings: { ...META.settings, pageId: "300" } };
    expect(page({ META_AD_ACCOUNT_ACME: "200", META_PAGE_ID_ACME: "9" }, entered)).toBe("300");
  });
});
