import { z } from "zod";
import { CHECK_KEYS, clientSlugSchema } from "./domain.ts";

export const QUEUE_PREFIX = "citeladder";
export const AGENTS_QUEUE = "agents";
export const AGENT_RUN_JOB = "agent_run";
export const AGENT_REQUESTS = ["creative_brief"] as const;
export type AgentRequest = (typeof AGENT_REQUESTS)[number];

export const agentRunPayloadSchema = z.object({
  clientId: clientSlugSchema,
  checkKey: z.enum(CHECK_KEYS),
  request: z.enum(AGENT_REQUESTS).optional(),
});
export type AgentRunPayload = z.infer<typeof agentRunPayloadSchema>;
