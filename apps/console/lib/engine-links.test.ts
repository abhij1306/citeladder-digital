import { describe, expect, it } from "vitest";
import { engineLinkBase, engineLinks } from "./engine-links";

const BASE = "http://listmonk:9000";
const NO_ENV: NodeJS.ProcessEnv = { NODE_ENV: "test" };
const QUEUED: NodeJS.ProcessEnv = { ...NO_ENV, REDIS_URL: "redis://redis:6379", LISTMONK_BASE_URL: BASE };

describe("engine links in the Console", () => {
  it("offers Listmonk writes when the engine is installed and the worker queue is reachable, without any engine token", () => {
    expect(engineLinks(NO_ENV)).toEqual({ listmonk: null, listmonkWrites: false, postiz: null });
    expect(engineLinks({ ...NO_ENV, LISTMONK_BASE_URL: BASE })).toMatchObject({ listmonkWrites: false });
    expect(engineLinks({ ...QUEUED, POSTIZ_BASE_URL: "https://social.test" })).toEqual({
      listmonk: BASE,
      listmonkWrites: true,
      postiz: "https://social.test",
    });
    expect(engineLinks({ ...QUEUED, LISTMONK_BASE_URL: " " })).toMatchObject({ listmonkWrites: false });
  });

  it("links the browser to public engine addresses while writes keep the internal one", () => {
    const env = {
      ...QUEUED,
      LISTMONK_PUBLIC_URL: "https://mail.example.test",
      POSTIZ_BASE_URL: "http://postiz:5000",
      POSTIZ_PUBLIC_URL: "https://social.example.test",
      N8N_BASE_URL: "http://n8n:5678",
      N8N_PUBLIC_URL: " ",
    };
    expect(engineLinks(env)).toEqual({
      listmonk: "https://mail.example.test",
      listmonkWrites: true,
      postiz: "https://social.example.test",
    });
    expect(engineLinkBase(env, "N8N")).toBeNull();
    expect(engineLinkBase({ NODE_ENV: "test", N8N_BASE_URL: "http://127.0.0.1:5678" }, "N8N")).toBe(
      "http://127.0.0.1:5678",
    );
  });
});
