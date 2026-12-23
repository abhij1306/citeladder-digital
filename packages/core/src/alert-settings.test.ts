import { describe, expect, it } from "vitest";
import { alertRecipientChangeSchema, alertRuleChangeSchema, newAlertRecipientSchema } from "./alert-settings.ts";

const wants = { alerts: true, dailySummary: false };

describe("newAlertRecipientSchema", () => {
  it("reads an Indian mobile number however it is typed", () => {
    const typed = ["98000 00001", "+91 98000-00001", "098000 00001", "919800000001"];
    const read = typed.map((address) =>
      newAlertRecipientSchema.parse({ channel: "whatsapp", address, agreed: true, ...wants }),
    );
    expect(read.map((row) => row.address)).toEqual(typed.map(() => "919800000001"));
  });

  it("keeps the country code typed on a number from elsewhere", () => {
    const typed = ["+65 9123 4567", "0065 9123 4567", "(+65) 9123-4567"];
    const read = typed.map((address) =>
      newAlertRecipientSchema.parse({ channel: "whatsapp", address, agreed: true, ...wants }),
    );
    expect(read.map((row) => row.address)).toEqual(typed.map(() => "6591234567"));
  });

  it("refuses a WhatsApp number that did not agree, a short number and a bad email", () => {
    const refused = [
      { channel: "whatsapp", address: "9800000001", agreed: false, ...wants },
      { channel: "whatsapp", address: "98000", agreed: true, ...wants },
      { channel: "email", address: "priya@", ...wants },
      { channel: "email", address: "priya@example.com", alerts: false, dailySummary: false },
    ];
    expect(refused.filter((row) => newAlertRecipientSchema.safeParse(row).success)).toEqual([]);
  });

  it("stores one spelling of an email", () => {
    const read = newAlertRecipientSchema.parse({ channel: "email", address: " Priya@Example.com ", ...wants });
    expect(read.address).toBe("priya@example.com");
  });
});

describe("alertRecipientChangeSchema", () => {
  it("lets a listed person be paused by turning both messages off", () => {
    const paused = { alerts: false, dailySummary: false };
    expect(alertRecipientChangeSchema.parse(paused)).toEqual(paused);
  });
});

describe("alertRuleChangeSchema", () => {
  it("keeps a limit inside the rule's range, and refuses one for a rule without a limit", () => {
    const spike = alertRuleChangeSchema("spend_spike");
    expect(spike.safeParse({ enabled: true, threshold: 60 }).success).toBe(true);
    expect(spike.safeParse({ enabled: true, threshold: 5 }).success).toBe(false);
    expect(alertRuleChangeSchema("connection_down").safeParse({ enabled: true, threshold: 5 }).success).toBe(false);
  });
});
