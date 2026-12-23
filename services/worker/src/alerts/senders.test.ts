import { createLogger } from "@citeladder/core";
import { describe, expect, it } from "vitest";
import { emailOutcome, emailSender, teamSendersFromEnv, templateParameter, type Mail } from "./senders.ts";

const OUTBOUND = {
  id: "4a5ae0a2-6f0c-4a3a-9d53-0a8c4c1b7f10",
  address: "919800000001",
  message: { title: "Acme: 2 alerts", lines: ["Ad spend up 60%.", "Meta Ads\nneeds attention."], path: "/alerts" },
  url: "https://console.example.com/c/acme/alerts",
};
const WHATSAPP = {
  META_GRAPH_BASE_URL: "https://graph.example.com/v27.0",
  ALERT_WHATSAPP_PHONE_ID: "12345",
  WHATSAPP_ALERTS_TOKEN: "test-token",
};
const logger = createLogger("test", () => undefined);

function whatsapp(answer: () => Promise<Response>) {
  const requests: { url: string; body: unknown }[] = [];
  const { whatsapp: sender } = teamSendersFromEnv(WHATSAPP, {
    logger,
    fetch: (url, init) => {
      requests.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      return answer();
    },
  });
  if (sender === null) throw new Error("WhatsApp sender is not configured");
  return { requests, sender };
}

const graphError = (status: number, code: number) => () =>
  Promise.resolve(Response.json({ error: { message: "nope", code } }, { status }));

describe("WhatsApp sender", () => {
  it("sends the approved template with one-line parameters", async () => {
    const { requests, sender } = whatsapp(() => Promise.resolve(Response.json({ messages: [{ id: "wamid.1" }] })));
    expect(await sender(OUTBOUND)).toEqual({ kind: "sent" });
    expect(requests).toEqual([
      {
        url: "https://graph.example.com/v27.0/12345/messages",
        body: {
          messaging_product: "whatsapp",
          to: "919800000001",
          type: "template",
          template: {
            name: "team_update",
            language: { code: "en" },
            components: [
              {
                type: "body",
                parameters: [
                  { type: "text", text: "Acme: 2 alerts" },
                  { type: "text", text: "Ad spend up 60%. Meta Ads needs attention." },
                  { type: "text", text: "https://console.example.com/c/acme/alerts" },
                ],
              },
            ],
          },
        },
      },
    ]);
  });

  it("asks once and tells a refusal, a rate limit and an unknown result apart", async () => {
    const refused = whatsapp(graphError(400, 132_001));
    expect(await refused.sender(OUTBOUND)).toEqual({ kind: "refused", reason: "WhatsApp: nope" });
    expect(await whatsapp(graphError(400, 130_429)).sender(OUTBOUND)).toMatchObject({ kind: "retry" });
    const broken = whatsapp(graphError(503, 2));
    expect(await broken.sender(OUTBOUND)).toMatchObject({ kind: "unknown" });
    expect(broken.requests).toHaveLength(1);
    const lost = whatsapp(() => Promise.reject(new Error("socket closed")));
    expect(await lost.sender(OUTBOUND)).toMatchObject({ kind: "unknown", reason: "socket closed" });
  });

  it("keeps parameters inside WhatsApp's rules", () => {
    expect(templateParameter("a\n\tb     c")).toBe("a b c");
    expect(templateParameter("x".repeat(5_000)).length).toBeLessThanOrEqual(700);
  });
});

describe("email sender", () => {
  it("sends plain text with the link and a stable message id", async () => {
    const mails: Mail[] = [];
    const sender = emailSender((mail) => Promise.resolve(mails.push(mail)), "Alerts <alerts@example.com>");
    expect(await sender({ ...OUTBOUND, address: "a@example.com" })).toEqual({ kind: "sent" });
    expect(mails[0]).toMatchObject({
      to: "a@example.com",
      subject: "Acme: 2 alerts",
      messageId: `<${OUTBOUND.id}@example.com>`,
    });
    expect(mails[0]?.text).toContain("Open in the Console: https://console.example.com/c/acme/alerts");
  });

  it("retries only when the server cannot have taken the mail", () => {
    const failure = (fields: object) => Object.assign(new Error("failed"), fields);
    expect(emailOutcome(failure({ responseCode: 550, command: "RCPT TO" })).kind).toBe("refused");
    expect(emailOutcome(failure({ responseCode: 451, command: "DATA" })).kind).toBe("retry");
    expect(emailOutcome(failure({ command: "CONN" })).kind).toBe("retry");
    expect(emailOutcome(failure({ code: "ETIMEDOUT", command: "DATA" })).kind).toBe("unknown");
  });
});

describe("teamSendersFromEnv", () => {
  it("leaves a channel off until it is set up", () => {
    const settings = { logger, fetch };
    expect(teamSendersFromEnv({}, settings)).toEqual({ email: null, whatsapp: null });
    expect(teamSendersFromEnv({ SMTP_HOST: "", ALERT_WHATSAPP_PHONE_ID: "" }, settings).email).toBeNull();
    const smtp = teamSendersFromEnv({ SMTP_HOST: "smtp.example.com", SMTP_FROM: "a@example.com" }, settings);
    expect(smtp.email).not.toBeNull();
  });
});
