import { z } from "zod";

export const LISTMONK_CAMPAIGN_STATUSES = ["draft", "scheduled", "running", "paused", "cancelled", "finished"] as const;
export type ListmonkCampaignStatus = (typeof LISTMONK_CAMPAIGN_STATUSES)[number];

const timestamp = z.iso.datetime({ offset: true });

export const listSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  tags: z.array(z.string()),
  subscriber_count: z.number().int().nonnegative(),
  subscriber_statuses: z.record(z.string(), z.number().int().nonnegative()).nullish(),
});
export type ListmonkList = z.infer<typeof listSchema>;

export const listsResponseSchema = z.object({
  data: z.object({ results: z.array(listSchema), total: z.number().int() }),
});

export const campaignSchema = z.object({
  id: z.number().int(),
  uuid: z.string(),
  name: z.string(),
  subject: z.string(),
  status: z.enum(LISTMONK_CAMPAIGN_STATUSES),
  lists: z.array(z.object({ id: z.number().int().nullable(), name: z.string() })),
  send_at: timestamp.nullable(),
  started_at: timestamp.nullable(),
  sent: z.number().int().nonnegative(),
});
export type ListmonkCampaign = z.infer<typeof campaignSchema>;

export const campaignDetailSchema = campaignSchema.extend({
  from_email: z.string(),
  type: z.string(),
  content_type: z.string(),
  body: z.string(),
  altbody: z.string().nullable(),
  messenger: z.string(),
  template_id: z.number().int().nullable(),
  tags: z.array(z.string()),
  headers: z.array(z.record(z.string(), z.string())),
});
export type ListmonkCampaignDetail = z.infer<typeof campaignDetailSchema>;

export const campaignsResponseSchema = z.object({
  data: z.object({
    results: z.array(campaignSchema),
    total: z.number().int(),
    per_page: z.number().int(),
    page: z.number().int(),
  }),
});

export const subscribersResponseSchema = z.object({
  data: z.object({
    results: z.array(
      z.object({
        email: z.string(),
        status: z.string(),
        lists: z.array(z.object({ id: z.number().int(), subscription_status: z.string() })),
      }),
    ),
    total: z.number().int().nonnegative(),
  }),
});

export const campaignResponseSchema = z.object({ data: campaignDetailSchema });
export const campaignStatusResponseSchema = z.object({ data: campaignSchema });
export const okResponseSchema = z.object({ data: z.literal(true) });

export const ANALYTICS_TYPES = ["views", "clicks", "bounces"] as const;
export type AnalyticsType = (typeof ANALYTICS_TYPES)[number];

export const analyticsResponseSchema = z.object({
  data: z.array(
    z.object({
      campaign_id: z.number().int(),
      count: z.number().int().nonnegative(),
      timestamp,
    }),
  ),
});
