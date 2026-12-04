import type { CheckKey } from "./domain.ts";

export const QUEUE_PREFIX = "citeladder";
export const AGENT_QUEUE = "agents";
export const AGENT_RUN_JOB = "agent_run";

export function manualRunJobId(run: { readonly clientId: string; readonly checkKey: CheckKey; readonly at: Date }) {
  const minute = run.at.toISOString().slice(0, 16).replaceAll(/\D/g, "");
  return `${AGENT_RUN_JOB}--${run.clientId}--${run.checkKey}--now-${minute}`;
}
