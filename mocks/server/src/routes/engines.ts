import { Hono, type Context } from "hono";
import { z } from "zod";
import { readParams, type Platform } from "../platform.ts";
import type { MockStore } from "../store.ts";

function engineError(status: number, message: string) {
  return { message, status };
}

export const chatwootPlatform: Platform = {
  prefix: "/chatwoot",
  authorized: (c) => (c.req.header("api_access_token") ?? "").length > 0,
  error: engineError,
};

export const listmonkPlatform: Platform = {
  prefix: "/listmonk",
  authorized: (c) => {
    const header = c.req.header("authorization") ?? "";
    const [user = "", token = ""] = header.startsWith("token ") ? header.slice("token ".length).split(":") : [];
    return user.length > 0 && token.length > 0 && !/\s/.test(header.slice("token ".length));
  },
  error: engineError,
};

const phone = z.string().regex(/^\+\d{8,15}$/);

const contactBody = z.object({
  inbox_id: z.coerce.number().int().positive(),
  name: z.string().max(255).optional(),
  phone_number: phone,
});

const conversationBody = z.object({
  inbox_id: z.coerce.number().int().positive(),
  contact_id: z.coerce.number().int().positive(),
  message: z.object({
    content: z.string().min(1),
    template_params: z.object({
      name: z.string().min(1),
      category: z.string().min(1),
      language: z.string().min(2),
      processed_params: z.record(z.string(), z.string()),
    }),
  }),
});

const txBody = z.object({
  subscriber_email: z.email(),
  template_id: z.coerce.number().int().positive(),
  data: z.record(z.string(), z.unknown()).default({}),
  content_type: z.enum(["html", "markdown", "plain"]).optional(),
});

function unprocessable(c: Context, message: string) {
  return c.json({ message, attributes: [] }, 422);
}

export function chatwootRoutes(store: MockStore) {
  const app = new Hono();

  app.get("/api/v1/accounts/:account/contacts/search", (c) => {
    const query = (c.req.query("q") ?? "").trim();
    const payload = store
      .state()
      .engineContacts.filter((contact) => query !== "" && contact.phoneNumber === query)
      .map((contact) => ({ id: Number(contact.id), name: contact.name, phone_number: contact.phoneNumber }));
    return c.json({ meta: { count: payload.length, current_page: 1 }, payload });
  });

  app.post("/api/v1/accounts/:account/contacts", async (c) => {
    const body = contactBody.safeParse(await readParams(c));
    if (!body.success) return unprocessable(c, "Invalid contact");
    if (store.state().engineContacts.some((contact) => contact.phoneNumber === body.data.phone_number)) {
      return unprocessable(c, "Phone number has already been taken");
    }
    const contact = { id: store.nextId(), name: body.data.name ?? "", phoneNumber: body.data.phone_number };
    store.update((state) => ({ ...state, engineContacts: [...state.engineContacts, contact] }));
    store.record({ method: "POST", path: c.req.path, body: { inbox_id: body.data.inbox_id } });
    return c.json({
      payload: {
        contact: { id: Number(contact.id), name: contact.name, phone_number: contact.phoneNumber },
        contact_inbox: { inbox_id: body.data.inbox_id, source_id: contact.phoneNumber.slice(1) },
      },
    });
  });

  app.post("/api/v1/accounts/:account/conversations", async (c) => {
    const body = conversationBody.safeParse(await readParams(c));
    if (!body.success) return unprocessable(c, "Invalid conversation");
    const params = body.data.message.template_params;
    const template = store
      .state()
      .data.whatsapp.templates.find(
        (entry) => entry.name === params.name && entry.language === params.language && entry.status === "APPROVED",
      );
    if (template === undefined) return unprocessable(c, "Template is not approved");
    if (!store.state().engineContacts.some((contact) => Number(contact.id) === body.data.contact_id)) {
      return c.json({ error: "Resource could not be found" }, 404);
    }
    const id = Number(store.nextId());
    store.record({ method: "POST", path: c.req.path, body: body.data });
    return c.json({
      id,
      account_id: Number(c.req.param("account")),
      inbox_id: body.data.inbox_id,
      status: "open",
      messages: [{ id: id + 1, content: body.data.message.content, message_type: 1 }],
    });
  });

  return app;
}

export function listmonkRoutes(store: MockStore) {
  const app = new Hono();

  app.post("/api/tx", async (c) => {
    const body = txBody.safeParse(await readParams(c));
    if (!body.success) return c.json({ message: "invalid transactional message" }, 400);
    store.record({ method: "POST", path: c.req.path, body: body.data });
    return c.json({ data: true });
  });

  return app;
}
