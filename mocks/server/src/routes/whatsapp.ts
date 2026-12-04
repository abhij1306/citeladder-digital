import { Hono, type Context } from "hono";
import { z } from "zod";
import type { MockDataset } from "../dataset.ts";
import { decodeCursor, encodeCursor, hasBearer, pick, readParams, type Platform } from "../platform.ts";
import type { MockStore } from "../store.ts";
import { metaPlatform } from "./meta.ts";

export const whatsappPlatform: Platform = { ...metaPlatform, prefix: "/whatsapp", authorized: hasBearer };

const TEMPLATE_FIELDS = ["id", "name", "language", "status", "category", "components"] as const;
const PAGE_LIMIT = 25;

const messageBody = z.discriminatedUnion("type", [
  z.object({
    messaging_product: z.literal("whatsapp"),
    to: z.string().regex(/^\+?\d{8,15}$/),
    type: z.literal("template"),
    template: z.object({
      name: z.string().min(1),
      language: z.object({ code: z.string().min(2) }),
      components: z.array(z.unknown()).optional(),
    }),
  }),
  z.object({
    messaging_product: z.literal("whatsapp"),
    to: z.string().regex(/^\+?\d{8,15}$/),
    type: z.literal("text"),
    text: z.object({ body: z.string().min(1) }),
  }),
]);

type Template = MockDataset["whatsapp"]["templates"][number];

function templateJson(template: Template) {
  return {
    id: template.id,
    name: template.name,
    language: template.language,
    status: template.status,
    category: template.category,
    components: [{ type: "BODY", text: template.bodyText }],
  };
}

function sendError(c: Context, code: number, message: string) {
  return c.json(
    {
      error: {
        message,
        type: "OAuthException",
        code,
        error_data: { messaging_product: "whatsapp", details: message },
        fbtrace_id: "MockTraceId",
      },
    },
    400,
  );
}

export function whatsappRoutes(store: MockStore) {
  const app = new Hono();

  app.get("/:version/:waba/message_templates", (c) => {
    const data = store.state().data;
    if (c.req.param("waba") !== data.accounts.whatsappBusinessAccountId) {
      return sendError(c, 100, `Unsupported get request. Object with ID '${c.req.param("waba")}' does not exist`);
    }
    const status = c.req.query("status");
    const name = c.req.query("name");
    const fields = c.req.query("fields")?.split(",") ?? TEMPLATE_FIELDS;
    const rows = data.whatsapp.templates
      .filter(
        (template) =>
          (status === undefined || template.status === status) && (name === undefined || template.name.includes(name)),
      )
      .map(templateJson);
    const offset = decodeCursor(c.req.query("after"));
    const end = offset + PAGE_LIMIT;
    return c.json({
      data: rows.slice(offset, end).map((row) => pick(row, ["id", ...fields])),
      paging: { cursors: { before: encodeCursor(offset), after: encodeCursor(end) } },
    });
  });

  app.post("/:version/:phone/messages", async (c) => {
    const data = store.state().data;
    if (c.req.param("phone") !== data.accounts.whatsappPhoneNumberId) {
      return sendError(c, 100, `Unsupported post request. Object with ID '${c.req.param("phone")}' does not exist`);
    }
    const body = messageBody.safeParse(await readParams(c));
    if (!body.success) return sendError(c, 100, "Invalid parameter");
    const message = body.data;
    const template =
      message.type === "template"
        ? data.whatsapp.templates.find(
            (entry) =>
              entry.name === message.template.name &&
              entry.language === message.template.language.code &&
              entry.status === "APPROVED",
          )
        : undefined;
    if (message.type === "template" && template === undefined) {
      return sendError(c, 132001, "Template name does not exist in the translation");
    }
    const id = `wamid.mock${store.nextId()}`;
    const waId = message.to.replace(/^\+/, "");
    store.update((state) => ({
      ...state,
      messages: [...state.messages, { id, to: waId, template: template?.name ?? "" }],
    }));
    store.record({ method: "POST", path: c.req.path, body: message });
    return c.json({
      messaging_product: "whatsapp",
      contacts: [{ input: message.to, wa_id: waId }],
      messages: [{ id, message_status: "accepted" }],
    });
  });

  return app;
}

export type StatusEvent = {
  readonly message: { readonly id: string; readonly to: string };
  readonly status: "sent" | "delivered" | "read" | "failed";
  readonly at: Date;
};

export function statusWebhook(data: MockDataset, event: StatusEvent) {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: data.accounts.whatsappBusinessAccountId,
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: {
                display_phone_number: data.accounts.whatsappDisplayPhoneNumber,
                phone_number_id: data.accounts.whatsappPhoneNumberId,
              },
              statuses: [
                {
                  id: event.message.id,
                  status: event.status,
                  timestamp: String(Math.floor(event.at.getTime() / 1000)),
                  recipient_id: event.message.to,
                },
              ],
            },
          },
        ],
      },
    ],
  };
}
