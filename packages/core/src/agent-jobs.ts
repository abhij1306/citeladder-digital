import { z } from "zod";
import { CHECK_KEYS, clientSlugSchema } from "./domain.ts";

export const AGENT_REQUESTS = ["creative_brief"] as const;
export type AgentRequest = (typeof AGENT_REQUESTS)[number];

export const agentRunPayloadSchema = z.object({
  clientId: clientSlugSchema,
  checkKey: z.enum(CHECK_KEYS),
  request: z.enum(AGENT_REQUESTS).optional(),
});
export type AgentRunPayload = z.infer<typeof agentRunPayloadSchema>;

export const TAG_COMPETITOR_AD_JOB = "tag_competitor_ad";
export const tagCompetitorAdPayloadSchema = z.object({ clientId: clientSlugSchema, adId: z.uuid() });
export type TagCompetitorAdPayload = z.infer<typeof tagCompetitorAdPayloadSchema>;
