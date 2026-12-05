import { blankToNull } from "@citeladder/adapters/kit";
import type { EngineLinks } from "./campaigns";

export type LinkedEngine = "LISTMONK" | "POSTIZ" | "N8N";

export function engineLinkBase(env: NodeJS.ProcessEnv, engine: LinkedEngine): string | null {
  const link = env[`${engine}_PUBLIC_URL`];
  return link === undefined ? blankToNull(env[`${engine}_BASE_URL`]) : blankToNull(link);
}

export function engineLinks(env: NodeJS.ProcessEnv): EngineLinks {
  return {
    listmonk: engineLinkBase(env, "LISTMONK"),
    listmonkWrites: blankToNull(env["LISTMONK_BASE_URL"]) !== null && blankToNull(env["REDIS_URL"]) !== null,
    postiz: engineLinkBase(env, "POSTIZ"),
  };
}
