import { CONTACT_KEY_PATTERN } from "@citeladder/core";
import { describe, expect, it } from "vitest";
import { contactKeyer, contactValue } from "./contact-key.ts";

const SECRET = "test-only-contact-key-secret";

describe("contact_key", () => {
  const key = contactKeyer(SECRET, "demo_home_textiles");

  it("is SHA-256 hex and never the plain value", () => {
    const hashed = key("customer10001@example.invalid");
    expect(hashed).toMatch(CONTACT_KEY_PATTERN);
    expect(hashed).not.toContain("customer10001");
  });

  it("gives one key for an email in any case and an Indian phone in any common spelling", () => {
    expect(key(" Customer10001@Example.INVALID ")).toBe(key("customer10001@example.invalid"));
    const phones = ["+91 98765 43210", "+919876543210", "919876543210", "09876543210", "98765-43210"];
    expect(new Set(phones.map(key)).size).toBe(1);
  });

  it("skips blank emails and phones when picking the value to hash", () => {
    expect(contactValue("", " ", "+91 98765 43210")).toBe("+91 98765 43210");
    expect(contactValue(null, "+")).toBeNull();
  });

  it("differs between clients for the same contact", () => {
    expect(contactKeyer(SECRET, "other_client")("+919876543210")).not.toBe(key("+919876543210"));
  });
});
