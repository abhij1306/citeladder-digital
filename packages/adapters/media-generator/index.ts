import { assetExtension, LIMITS, type AssetContentType, type ConnectedGenerator } from "@citeladder/core";
import { trimSlashes, type Fetch } from "@citeladder/core/http";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { z } from "zod";

export type Candidate = { readonly body: Uint8Array; readonly contentType: AssetContentType };
export type GenerateRequest = { readonly prompt: string; readonly count: number };

export type MediaGenerator = {
  readonly kind: ConnectedGenerator["kind"];
  readonly model: string;
  readonly generate: (request: GenerateRequest) => Promise<readonly Candidate[]>;
};

export class GeneratorError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GeneratorError";
  }
}

export const GENERATE_TIMEOUT_MS = 120_000;

const contentTypeSchema = z.string().refine((value): value is AssetContentType => assetExtension(value) !== null);

function decode(data: string, contentType: AssetContentType): Candidate {
  const body = new Uint8Array(Buffer.from(data, "base64"));
  if (body.byteLength === 0 || body.byteLength > LIMITS.adAssetBytes) {
    throw new GeneratorError(`the generator returned an asset of ${body.byteLength} bytes`);
  }
  return { body, contentType };
}

function enough(candidates: readonly Candidate[], request: GenerateRequest): readonly Candidate[] {
  if (candidates.length === 0) throw new GeneratorError("the generator returned no image or video");
  return candidates.slice(0, request.count);
}

const apiResponseSchema = z.object({
  data: z.array(z.object({ b64_json: z.string().min(1), mime_type: contentTypeSchema })).min(1),
});

function apiGenerator(config: Extract<ConnectedGenerator, { kind: "api" }>, deps: GeneratorDeps): MediaGenerator {
  return {
    kind: "api",
    model: config.model,
    generate: async (request) => {
      const response = await deps.fetch(`${trimSlashes(config.endpoint)}/v1/images/generations`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${deps.secret}`,
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({ model: config.model, prompt: request.prompt, n: request.count }),
        signal: AbortSignal.timeout(GENERATE_TIMEOUT_MS),
      });
      if (!response.ok) throw new GeneratorError(`the generator API answered ${response.status}`);
      const parsed = apiResponseSchema.safeParse(await response.json().catch(() => null));
      if (!parsed.success) throw new GeneratorError("the generator API answered in an unexpected shape");
      return enough(
        parsed.data.data.map((item) => decode(item.b64_json, item.mime_type)),
        request,
      );
    },
  };
}

const mcpContentSchema = z.array(
  z.union([
    z.object({ type: z.literal("image"), data: z.string().min(1), mimeType: contentTypeSchema }),
    z.object({ type: z.string() }),
  ]),
);

function mcpGenerator(config: Extract<ConnectedGenerator, { kind: "mcp" }>, deps: GeneratorDeps): MediaGenerator {
  return {
    kind: "mcp",
    model: config.model,
    generate: async (request) => {
      const client = new Client({ name: "citeladder-media", version: "1.0.0" });
      try {
        await client.connect(
          new StreamableHTTPClientTransport(new URL(config.endpoint), {
            fetch: (url, init) => deps.fetch(url.toString(), init),
            requestInit: { headers: { authorization: `Bearer ${deps.secret}` } },
          }),
        );
        const result = await client.callTool(
          { name: config.tool, arguments: { prompt: request.prompt, model: config.model, count: request.count } },
          { timeout: GENERATE_TIMEOUT_MS },
        );
        if (result.isError === true) throw new GeneratorError(`the generator tool ${config.tool} returned an error`);
        const content = mcpContentSchema.safeParse(result.content);
        if (!content.success) throw new GeneratorError("the generator tool answered in an unexpected shape");
        const images = content.data.flatMap((item) =>
          "data" in item && "mimeType" in item ? [decode(item.data, item.mimeType)] : [],
        );
        return enough(images, request);
      } finally {
        await client.close();
      }
    },
  };
}

export type GeneratorDeps = { readonly secret: string; readonly fetch: Fetch };

export function mediaGenerator(config: ConnectedGenerator, deps: GeneratorDeps): MediaGenerator {
  switch (config.kind) {
    case "api":
      return apiGenerator(config, deps);
    case "mcp":
      return mcpGenerator(config, deps);
    default: {
      const unreachable: never = config;
      return unreachable;
    }
  }
}
