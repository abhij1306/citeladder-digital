import { LIMITS, RUNWAY_RATIO, type ConnectedGenerator } from "@citeladder/core";
import { trimSlashes } from "@citeladder/core/http";
import { z } from "zod";
import {
  candidateOf,
  GeneratorError,
  type Candidate,
  type GenerateRequest,
  type GeneratorDeps,
  type MediaGenerator,
} from "./candidate.ts";

type RunwayConfig = Extract<ConnectedGenerator, { kind: "runway" }>;
type Ctx = { readonly config: RunwayConfig; readonly deps: GeneratorDeps };

export const RUNWAY_VERSION = "2024-11-06";
export const RUNWAY_POLL_MS = 5_000;
export const RUNWAY_WAIT_MS = 600_000;
const REQUEST_TIMEOUT_MS = 30_000;
const DOWNLOAD_TIMEOUT_MS = 120_000;
const DOWNLOAD_TRIES = 3;
const REASON_CHARS = 200;
const MP4_BRAND = { from: 4, to: 8, text: "ftyp" } as const;

const cost = z.object({ credits: z.number().min(0) });
const createdSchema = z.object({ id: z.uuid() });
const errorSchema = z.object({ error: z.string() });
const taskSchema = z.discriminatedUnion("status", [
  z.object({ status: z.enum(["PENDING", "THROTTLED", "RUNNING"]) }),
  z.object({ status: z.literal("CANCELLED") }),
  z.object({ status: z.literal("FAILED"), failureCode: z.string().nullish(), cost: cost.optional() }),
  z.object({ status: z.literal("SUCCEEDED"), output: z.array(z.url()).min(1) }),
]);
type Task = z.infer<typeof taskSchema>;
type Failed = Extract<Task, { status: "FAILED" }>;

function call({ config, deps }: Ctx, request: { readonly path: string; readonly method: string; body?: unknown }) {
  return deps.fetch(`${trimSlashes(config.endpoint)}/v1/${request.path}`, {
    method: request.method,
    headers: {
      authorization: `Bearer ${deps.secret}`,
      "x-runway-version": RUNWAY_VERSION,
      accept: "application/json",
      ...(request.body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
}

async function refusal(response: Response): Promise<GeneratorError> {
  const body = errorSchema.safeParse(await response.json().catch(() => null));
  const detail = body.success ? body.data.error.slice(0, REASON_CHARS) : "no reason given";
  const message = `Runway answered ${response.status}: ${detail}`;
  switch (response.status) {
    case 401:
      return new GeneratorError(message, "Runway did not accept the API key. Ask an admin to store a new one.");
    case 429:
      return new GeneratorError(message, "Runway's limit for this account is reached. Try again later.");
    case 400:
      return new GeneratorError(message, `Runway refused the request: ${detail}`);
    default:
      return new GeneratorError(message, "Runway could not take the request. Try again in a few minutes.");
  }
}

function startUri({ body, contentType }: Candidate): string {
  return `data:${contentType};base64,${Buffer.from(body).toString("base64")}`;
}

async function startTask(ctx: Ctx, { prompt, startImage }: GenerateRequest): Promise<string> {
  const response = await call(ctx, {
    path: startImage === null ? "text_to_video" : "image_to_video",
    method: "POST",
    body: {
      model: ctx.config.model,
      promptText: prompt,
      ratio: RUNWAY_RATIO,
      duration: ctx.config.seconds,
      ...(startImage === null ? {} : { promptImage: startUri(startImage) }),
    },
  });
  if (!response.ok) throw await refusal(response);
  const created = createdSchema.safeParse(await response.json().catch(() => null));
  if (!created.success) throw new GeneratorError("Runway answered in an unexpected shape");
  return created.data.id;
}

async function readTask(ctx: Ctx, id: string): Promise<Task | null> {
  const response = await call(ctx, { path: `tasks/${id}`, method: "GET" }).catch(() => null);
  if (response === null || response.status === 429 || response.status >= 500) return null;
  if (!response.ok) throw await refusal(response);
  const task = taskSchema.safeParse(await response.json().catch(() => null));
  if (!task.success) throw new GeneratorError("Runway answered in an unexpected shape");
  return task.data;
}

function failure({ failureCode, cost: charged }: Failed): GeneratorError {
  const code = failureCode ?? "no code";
  const reason = code.includes("SAFETY")
    ? "Runway's content check refused this video. Change the direction and try again."
    : "Runway could not make this video. Try again in a few minutes.";
  const credits = charged?.credits;
  const billed = credits === undefined || credits === 0 ? "" : ` Runway still charged ${credits} credits.`;
  return new GeneratorError(`Runway task failed: ${code}`, `${reason}${billed}`);
}

async function finished(ctx: Ctx, id: string): Promise<readonly string[]> {
  const deadline = ctx.deps.now() + RUNWAY_WAIT_MS;
  while (ctx.deps.now() < deadline) {
    await ctx.deps.sleep(RUNWAY_POLL_MS);
    const task = await readTask(ctx, id);
    switch (task?.status) {
      case "SUCCEEDED":
        return task.output;
      case "FAILED":
        throw failure(task);
      case "CANCELLED":
        throw new GeneratorError("Runway task was cancelled", "This video was cancelled in Runway.");
      case "PENDING":
      case "THROTTLED":
      case "RUNNING":
      case undefined:
        break;
      default: {
        const unreachable: never = task;
        return unreachable;
      }
    }
  }
  const stopped = await call(ctx, { path: `tasks/${id}`, method: "DELETE" }).catch(() => null);
  const minutes = RUNWAY_WAIT_MS / 60_000;
  const ending =
    stopped?.ok === true
      ? "so the video was cancelled. Runway may still charge for it."
      : "and the video could not be cancelled. It may still be running and charged in your Runway account.";
  throw new GeneratorError(
    `Runway task ${id} did not finish`,
    `Runway did not finish in ${minutes} minutes, ${ending}`,
  );
}

function trusted({ config }: Ctx, url: string): string {
  const { protocol, origin } = new URL(url);
  if (protocol === "https:" || origin === new URL(config.endpoint).origin) return url;
  throw new GeneratorError("Runway returned a video address that is not https");
}

function isMp4(body: Uint8Array): boolean {
  return Buffer.from(body.subarray(MP4_BRAND.from, MP4_BRAND.to)).toString("latin1") === MP4_BRAND.text;
}

function tooLarge(): GeneratorError {
  return new GeneratorError("the Runway video is over the size limit", "The video is too large to store here.");
}

async function limitedBody(response: Response): Promise<Uint8Array | null> {
  const reader = response.body?.getReader();
  if (reader === undefined) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const part = await reader.read().catch(() => null);
    if (part === null) return null;
    if (part.done) return new Uint8Array(Buffer.concat(chunks));
    size += part.value.byteLength;
    if (size > LIMITS.adAssetBytes) {
      await reader.cancel().catch(() => null);
      throw tooLarge();
    }
    chunks.push(part.value);
  }
}

async function downloadOnce(ctx: Ctx, url: string): Promise<Uint8Array | null> {
  const response = await ctx.deps.fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) }).catch(() => null);
  if (response?.ok !== true) return null;
  return limitedBody(response);
}

async function download(ctx: Ctx, url: string): Promise<Candidate> {
  for (let attempt = 1; attempt <= DOWNLOAD_TRIES; attempt += 1) {
    const body = await downloadOnce(ctx, url);
    if (body !== null) {
      if (!isMp4(body)) throw new GeneratorError("Runway returned a file that is not an MP4 video");
      return candidateOf(body, "video/mp4");
    }
    if (attempt < DOWNLOAD_TRIES) await ctx.deps.sleep(RUNWAY_POLL_MS);
  }
  throw new GeneratorError(
    "the Runway video could not be downloaded",
    "The video was made, but it could not be downloaded. It is still in your Runway account.",
  );
}

export function runwayGenerator(config: RunwayConfig, deps: GeneratorDeps): MediaGenerator {
  const ctx = { config, deps };
  return {
    kind: "runway",
    model: config.model,
    generate: async (request) => {
      const id = await startTask(ctx, request);
      const [url] = await finished(ctx, id);
      if (url === undefined) throw new GeneratorError("Runway returned no video");
      return [await download(ctx, trusted(ctx, url))];
    },
  };
}
