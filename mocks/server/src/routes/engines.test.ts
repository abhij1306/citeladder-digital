import { describe, expect, it } from "vitest";
import { z } from "zod";
import { mockApp } from "../testing.ts";

const chatwoot = { api_access_token: "cw-test" };
const listmonk = { authorization: "token api:secret" };
const accounts = "/chatwoot/api/v1/accounts/1";

function conversation(contactId: number, name = "abandoned_checkout_reminder") {
  return {
    inbox_id: 2,
    contact_id: contactId,
    message: {
      content: name,
      template_params: { name, category: "MARKETING", language: "en", processed_params: { "1": "Customer" } },
    },
  };
}

describe("chatwoot and listmonk mocks", () => {
  it("finds or creates a WhatsApp contact and opens a conversation with an approved template", async () => {
    const { call, send } = mockApp();
    const search = `${accounts}/contacts/search?q=%2B919000010001`;
    await expect(call(search, { headers: chatwoot })).resolves.toMatchObject({ body: { payload: [] } });
    const created = await send(`${accounts}/contacts`, {
      headers: chatwoot,
      json: { inbox_id: 2, name: "Customer", phone_number: "+919000010001" },
    });
    expect(created).toMatchObject({ status: 200, body: { payload: { contact: { phone_number: "+919000010001" } } } });
    const duplicate = await send(`${accounts}/contacts`, {
      headers: chatwoot,
      json: { inbox_id: 2, phone_number: "+919000010001" },
    });
    expect(duplicate.status).toBe(422);
    const found = await call(search, { headers: chatwoot });
    expect(found.body).toMatchObject({ meta: { count: 1 }, payload: [{ phone_number: "+919000010001" }] });
    const id = z.object({ payload: z.array(z.object({ id: z.number() })) }).parse(found.body).payload[0]?.id ?? 0;
    const opened = await send(`${accounts}/conversations`, { headers: chatwoot, json: conversation(id) });
    expect(opened).toMatchObject({ status: 200, body: { inbox_id: 2, status: "open" } });
  });

  it("refuses unapproved templates, unknown contacts and missing tokens", async () => {
    const { send, call } = mockApp();
    const rejected = await send(`${accounts}/conversations`, {
      headers: chatwoot,
      json: conversation(1, "festive_offer"),
    });
    expect(rejected.status).toBe(422);
    const unknown = await send(`${accounts}/conversations`, { headers: chatwoot, json: conversation(42) });
    expect(unknown.status).toBe(404);
    await expect(call(`${accounts}/contacts/search?q=x`)).resolves.toMatchObject({ status: 401 });
  });

  it("records transactional emails and the conversation for tests to assert", async () => {
    const { send, store } = mockApp();
    const tx = await send("/listmonk/api/tx", {
      headers: listmonk,
      json: { subscriber_email: "customer10001@example.invalid", template_id: 5, data: { code: "CART5" } },
    });
    expect(tx).toMatchObject({ status: 200, body: { data: true } });
    const invalid = await send("/listmonk/api/tx", { headers: listmonk, json: { subscriber_email: "nope" } });
    expect(invalid.status).toBe(400);
    const unauthorised = await send("/listmonk/api/tx", { headers: {}, json: {} });
    expect(unauthorised.status).toBe(401);
    expect(store.writes().map((write) => write.path)).toEqual(["/listmonk/api/tx"]);
  });
});
