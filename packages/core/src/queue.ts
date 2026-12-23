import type { CheckKey } from "./domain.ts";

export const QUEUE_PREFIX = "citeladder";
export const AGENT_QUEUE = "agents";
export const AGENT_RUN_JOB = "agent_run";

export function manualRunJobId(run: { readonly clientId: string; readonly checkKey: CheckKey; readonly at: Date }) {
  const minute = run.at.toISOString().slice(0, 16).replaceAll(/\D/g, "");
  return `${AGENT_RUN_JOB}--${run.clientId}--${run.checkKey}--now-${minute}`;
}

export const PULL_SOURCE_JOB = "pull_source";
export const CONNECTION_QUEUE = "connections";
export const CHECK_CONNECTIONS_JOB = "check_connections";

export const SEND_TEAM_MESSAGES_JOB = "send_team_messages";

export function connectionCheckJobId(check: { readonly clientId: string; readonly at: Date }) {
  const millisecond = check.at.toISOString().replaceAll(/\D/g, "");
  return `${CHECK_CONNECTIONS_JOB}--${check.clientId}--saved-${millisecond}`;
}
