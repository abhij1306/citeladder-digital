import { describe, expect, it } from "vitest";
import { AUTH, mockApp } from "../testing.ts";

const headers = AUTH.bearer;
const messages = "/whatsapp/v27.0/200000000002/messages";

function template(name: string, code = "en") {
  return {
    headers,
    json: {
      messaging_product: "whatsapp",
      to: "+919000010001",
      type: "template",
      template: { name, language: { code } },
    },
  };
}

describe("whatsapp cloud API mock", () => {
  it("lists message templates with status and filters by status", async () => {
    const { call } = mockApp();
    const all = await call("/whatsapp/v27.0/200000000001/message_templates", { headers });
    const approved = await call("/whatsapp/v27.0/200000000001/message_templates?status=APPROVED&fields=name,status", {
      headers,
    });
    expect(all.body).toMatchObject({
      data: [
        {
          id: "400000000001",
          name: "abandoned_checkout_reminder",
          status: "APPROVED",
          category: "MARKETING",
          language: "en",
        },
        { name: "order_confirmation" },
        { name: "festive_offer", status: "REJECTED" },
        { name: "win_back_offer", status: "PENDING" },
      ],
    });
    const trimmed = await call("/whatsapp/v27.0/200000000001/message_templates?limit=1&fields=name, status", {
      headers,
    });
    expect(trimmed.body).toMatchObject({
      data: [{ id: "400000000001", name: "abandoned_checkout_reminder", status: "APPROVED" }],
      paging: { next: expect.stringContaining("after=") as unknown },
    });
    expect(approved.body).toMatchObject({
      data: [
        { id: "400000000001", name: "abandoned_checkout_reminder", status: "APPROVED" },
        { id: "400000000002", name: "order_confirmation", status: "APPROVED" },
      ],
    });
  });

  it("accepts an approved template send, records it and emits delivery status webhooks", async () => {
    const received: Request[] = [];
    const { call, send } = mockApp({
      app: {
        deliver: (request) => {
          received.push(request);
          return Promise.resolve(new Response(null, { status: 200 }));
        },
      },
    });
    const sent = await send(messages, template("abandoned_checkout_reminder"));
    expect(sent.body).toEqual({
      messaging_product: "whatsapp",
      contacts: [{ input: "+919000010001", wa_id: "919000010001" }],
      messages: [{ id: "wamid.mock900000002", message_status: "accepted" }],
    });
    expect((await call("/_admin/log?prefix=/whatsapp")).body).toMatchObject({
      writes: [{ path: messages, body: { template: { name: "abandoned_checkout_reminder" } } }],
    });

    const emitted = await send("/_admin/emit/whatsapp", {
      headers: {},
      json: {
        message_id: "wamid.mock900000002",
        status: "delivered",
        callback_url: "http://chatwoot.test/webhooks/whatsapp",
      },
    });

    expect(emitted.body).toMatchObject({ delivered: [{ kind: "delivered", status: 200 }] });
    expect(JSON.parse((await received[0]?.text()) ?? "")).toMatchObject({
      object: "whatsapp_business_account",
      entry: [
        {
          id: "200000000001",
          changes: [
            {
              field: "messages",
              value: { statuses: [{ id: "wamid.mock900000002", status: "delivered", recipient_id: "919000010001" }] },
            },
          ],
        },
      ],
    });
  });

  it("rejects templates that are not approved or not in that language without recording", async () => {
    const { call, send } = mockApp();
    const rejected = await send(messages, template("festive_offer"));
    const wrongLanguage = await send(messages, template("order_confirmation", "hi"));
    expect(rejected.status).toBe(400);
    expect(rejected.body).toMatchObject({ error: { code: 132001 } });
    expect(wrongLanguage.status).toBe(400);
    expect((await call("/_admin/log")).body).toEqual({ writes: [] });
  });

  it("refuses an unknown phone number id", async () => {
    const { send } = mockApp();
    const response = await send("/whatsapp/v27.0/1/messages", template("order_confirmation"));
    expect(response.status).toBe(400);
  });
});
