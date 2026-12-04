import { z } from "zod";

export const POSTIZ_STATES = ["QUEUE", "PUBLISHED", "ERROR", "DRAFT"] as const;
export type PostizState = (typeof POSTIZ_STATES)[number];

export const postSchema = z.object({
  id: z.string().min(1),
  publishDate: z.iso.datetime({ offset: true }),
  releaseURL: z.string().nullish(),
  releaseId: z.string().nullish(),
  state: z.enum(POSTIZ_STATES),
  group: z.string().nullish(),
  integration: z.object({ id: z.string(), providerIdentifier: z.string().min(1), name: z.string().nullish() }),
});
export type PostizPost = z.infer<typeof postSchema>;

export const postsResponseSchema = z.object({ posts: z.array(postSchema) });

const count = z.union([z.number(), z.string()]).transform((value) => Number(value));

export const metricSchema = z.object({
  label: z.string(),
  total: count.optional(),
  data: z.array(z.object({ total: count, date: z.string() })).default([]),
});
export type PostizMetric = z.infer<typeof metricSchema>;

export const postAnalyticsResponseSchema = z.union([z.array(metricSchema), z.object({ missing: z.literal(true) })]);

export const statusResponseSchema = z.object({ id: z.string(), state: z.enum(POSTIZ_STATES) });
export const connectedResponseSchema = z.object({ connected: z.boolean() });
