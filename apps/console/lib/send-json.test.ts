import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { failureText, notSentText, postJson, sendJson } from "./send-json";
import { refusalText, startRun } from "./skill-run";
import { sendWrite, writeFailureText } from "./send-write";

const NOT_SENT = "The sheet was not sent. Check your connection and try again.";
const RUN_ID = "7b1d3c5e-2a4f-4b6d-8e0a-9c1b2d3e4f5a";

const answers = new Map<string, { readonly status: number; readonly body: string }>([
  ["/ok", { status: 200, body: JSON.stringify({ saved: 3 }) }],
  ["/empty", { status: 200, body: "" }],
  ["/broken", { status: 500, body: "<html></html>" }],
  ["/signed-out", { status: 401, body: JSON.stringify({ error: { code: "unauthenticated" } }) }],
  ["/forbidden", { status: 403, body: JSON.stringify({ error: { code: "forbidden" } }) }],
  ["/conflict", { status: 409, body: JSON.stringify({ error: { code: "conflict", fields: ["name"] } }) }],
  ["/invalid", { status: 400, body: JSON.stringify({ error: { code: "invalid", fields: ["csv"] } }) }],
  ["/applied", { status: 200, body: JSON.stringify({ outcome: { kind: "applied", ref: "11" } }) }],
  ["/started", { status: 202, body: JSON.stringify({ run_id: RUN_ID, status: "queued" }) }],
  [
    "/capped",
    {
      status: 409,
      body: JSON.stringify({ error: { code: "conflict" }, refused: { reason: "daily_cap", message: "Cap reached." } }),
    },
  ],
]);
const saved = z.object({ saved: z.number() });

describe("Console writes over HTTP", () => {
  let server: Server;
  let base = "";

  beforeAll(async () => {
    server = createServer((request, response) => {
      const answer = answers.get(request.url ?? "") ?? { status: 404, body: "" };
      response.writeHead(answer.status, { "content-type": "application/json" }).end(answer.body);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  const notice = async (path: string) => {
    const answer = await postJson(`${base}${path}`, {}, saved);
    return answer.kind === "ok" ? answer.data : notSentText(answer, NOT_SENT);
  };

  it("returns the parsed answer, and fails one that does not match", async () => {
    expect(await postJson(`${base}/ok`, {}, saved)).toEqual({ kind: "ok", data: { saved: 3 } });
    expect(await postJson(`${base}/empty`, {}, saved)).toEqual({ kind: "failed" });
    expect(await postJson(`${base}/broken`, {}, z.unknown())).toEqual({ kind: "failed" });
  });

  it("names an expired sign-in, missing access or a conflict instead of blaming the connection", async () => {
    expect(await notice("/signed-out")).toBe("Your sign-in has expired. Reload the page to sign in again.");
    expect(await notice("/forbidden")).toBe(
      "You are not allowed to make this change. Reload the page to check your access.",
    );
    expect(await notice("/conflict")).toBe(
      "This change conflicts with the current data. Reload the page and try again.",
    );
    expect(await notice("/invalid")).toBe(NOT_SENT);
    expect(await notice("/broken")).toBe(NOT_SENT);
  });

  it("accepts any body for a plain save and keeps the refused fields", async () => {
    expect((await sendJson({ url: `${base}/empty`, method: "PATCH", body: {} })).kind).toBe("ok");
    expect(await sendJson({ url: `${base}/invalid`, method: "POST", body: {} })).toMatchObject({
      kind: "rejected",
      code: "invalid",
      fields: ["csv"],
    });
    expect(failureText({ kind: "failed" })).toBe("The change was not saved. Check your connection and try again.");
  });

  it("passes on the engine outcome and why a write was refused", async () => {
    expect(await sendWrite({ url: `${base}/applied`, method: "PATCH", body: {} })).toEqual({
      kind: "outcome",
      outcome: { kind: "applied", ref: "11" },
    });
    const refused = await sendWrite({ url: `${base}/signed-out`, method: "PATCH", body: {} });
    expect(refused.kind === "outcome" ? null : writeFailureText(refused)).toBe(
      "Your sign-in has expired. Reload the page to sign in again.",
    );
  });

  it("starts a skill run or repeats the server's reason for refusing it", async () => {
    expect(await startRun(`${base}/started`, {})).toMatchObject({ kind: "ok", data: { run_id: RUN_ID } });
    const capped = await startRun(`${base}/capped`, {});
    expect(capped.kind === "ok" ? null : refusalText(capped)).toBe("Cap reached.");
  });
});
