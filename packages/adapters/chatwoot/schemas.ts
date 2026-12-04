import { z } from "zod";

export const WHATSAPP_CHANNEL = "Channel::Whatsapp";

export const templateSchema = z.object({
  name: z.string(),
  language: z.string(),
  status: z.string(),
  category: z.string().nullish(),
  components: z.array(z.object({ type: z.string(), text: z.string().nullish() })).nullish(),
});
export type WhatsappTemplate = z.infer<typeof templateSchema>;

export const inboxSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  channel_type: z.string(),
  message_templates: z.array(templateSchema).nullish(),
});
export type ChatwootInbox = z.infer<typeof inboxSchema>;
export const inboxesResponseSchema = z.object({ payload: z.array(inboxSchema) });

export const CAMPAIGN_STATUSES = ["active", "processing", "completed"] as const;

export const campaignSchema = z.object({
  id: z.number().int(),
  title: z.string(),
  description: z.string().nullish(),
  campaign_status: z.enum(CAMPAIGN_STATUSES),
  campaign_type: z.string(),
  inbox: z.object({ id: z.number().int() }),
  template_params: z.object({ name: z.string(), language: z.string() }).nullish(),
  scheduled_at: z.number().int().nullish(),
});
export type ChatwootCampaign = z.infer<typeof campaignSchema>;
export const campaignsResponseSchema = z.array(campaignSchema);

export const labelsResponseSchema = z.object({
  payload: z.array(z.object({ id: z.number().int(), title: z.string() })),
});

export const conversationsResponseSchema = z.object({
  data: z.object({
    payload: z.array(z.object({ id: z.number().int(), created_at: z.number().int() })),
  }),
});

export const MESSAGE_TYPE = { incoming: 0, outgoing: 1 } as const;
export const MESSAGES_PAGE_SIZE = 20;

export const messagesResponseSchema = z.object({
  payload: z.array(
    z.object({
      id: z.number().int(),
      message_type: z.number().int(),
      status: z.string().nullish(),
      created_at: z.number().int(),
    }),
  ),
});

export const contactsResponseSchema = z.object({
  payload: z.array(z.object({ id: z.number().int(), phone_number: z.string().nullish() })),
});
