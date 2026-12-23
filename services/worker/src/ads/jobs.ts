import { randomUUID } from "node:crypto";
import { adAssetKey, type AssetStore } from "@citeladder/adapters/asset-store";
import type { Fetch } from "@citeladder/adapters/kit";
import { GeneratorError, mediaGenerator, type Candidate } from "@citeladder/adapters/media-generator";
import type { MetaAdsConfig } from "@citeladder/adapters/meta-ads";
import type { AdWriter, AdWriterInput, PromptMedium } from "@citeladder/agent-runtime";
import {
  assetContentType,
  checkPrompt,
  formatInr,
  generateAllowance,
  LIMITS,
  type AdCopyPayload,
  type AdCopyResult,
  type AdGeneratePayload,
  type AdGenerateResult,
  type ConnectedGenerator,
  type Logger,
} from "@citeladder/core";
import {
  adDraftById,
  competitorNames,
  creatorVisuals,
  draftAssetRoom,
  draftProduct,
  claimVisual,
  endVisual,
  startVisual,
  failCopy,
  generationUsage,
  insertAdAssets,
  mediaGeneratorConfig,
  saveCopy,
  schema,
  startPictures,
  type AdDraftDetail,
  type Database,
} from "@citeladder/db";
import { eq } from "drizzle-orm";
import type { Configured } from "../configured.ts";

export type AdJobDeps = {
  readonly db: Database;
  readonly writer: AdWriter;
  readonly store: AssetStore;
  readonly secret: (name: string) => Promise<string | null>;
  readonly meta: (clientId: string) => Configured<MetaAdsConfig>;
  readonly fetch: Fetch;
  readonly sleep: (ms: number) => Promise<unknown>;
  readonly logger: Logger;
  readonly now: () => Date;
};

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function writerInput(deps: AdJobDeps, clientId: string, draft: AdDraftDetail): Promise<AdWriterInput> {
  const productId = draft.brief.product_id;
  const [product, competitors] = await Promise.all([
    productId === null ? null : draftProduct(deps.db, { clientId, productId }),
    competitorNames(deps.db, clientId),
  ]);
  return {
    clientId,
    brief: draft.brief.text,
    product:
      product === null
        ? null
        : { title: product.title, price: product.mrpPaise === null ? null : formatInr(product.mrpPaise) },
    competitors,
  };
}

export async function runAdCopy(deps: AdJobDeps, payload: AdCopyPayload): Promise<AdCopyResult> {
  const draft = await adDraftById(deps.db, payload);
  if (draft === null) return { kind: "failed", reason: "The draft no longer exists." };
  const input = await writerInput(deps, payload.clientId, draft);
  const copy = await deps.writer.writeCopy(input).catch((error: unknown) => {
    deps.logger.warn("ad copy not written", { client: payload.clientId, draft: payload.draftId, error: reason(error) });
    return null;
  });
  if (copy === null) {
    const failure = "Claude did not return usable copy. Try again.";
    await failCopy(deps.db, { ...payload, reason: failure });
    return { kind: "failed", reason: failure };
  }
  await saveCopy(deps.db, { ...payload, copy });
  return { kind: "written" };
}

async function actorOf(db: Database, userId: string) {
  const [user] = await db
    .select({ id: schema.users.id, email: schema.users.email })
    .from(schema.users)
    .where(eq(schema.users.id, userId));
  return user;
}

function savedOutcome(saved: "saved" | "full" | "capped", assets: number): AdGenerateResult {
  switch (saved) {
    case "saved":
      return { kind: "generated", assets };
    case "full":
      return { kind: "failed", reason: "This draft holds the most visuals it can. Start a new draft." };
    case "capped":
      return {
        kind: "capped",
        reason: "This client reached its monthly generation cap while this ran. Nothing was added.",
      };
    default: {
      const unreachable: never = saved;
      return unreachable;
    }
  }
}

type StartPicture =
  { readonly kind: "ok"; readonly image: Candidate | null } | { readonly kind: "refused"; readonly reason: string };

async function startPicture(
  deps: AdJobDeps,
  input: { readonly config: ConnectedGenerator; readonly payload: AdGeneratePayload; readonly draft: AdDraftDetail },
): Promise<StartPicture> {
  const { config, payload, draft } = input;
  if (payload.startAssetId === null) return { kind: "ok", image: null };
  if (config.kind !== "runway") {
    return { kind: "refused", reason: "The connected generator can't start from a picture. Reload and try again." };
  }
  const creatorContent = await creatorVisuals(deps.db, payload);
  const choice = startPictures(draft, creatorContent).find((asset) => asset.id === payload.startAssetId);
  if (choice === undefined) return { kind: "refused", reason: "This picture can't start a video. Choose another one." };
  const [stored, contentType] = [await deps.store.get(choice.storageRef), assetContentType(choice.storageRef)];
  if (stored === null || contentType === null) {
    return { kind: "refused", reason: "The picture's file is missing. Upload it again." };
  }
  if (stored.body.byteLength > LIMITS.adStartImageBytes) {
    const megabytes = LIMITS.adStartImageBytes / 1_000_000;
    return { kind: "refused", reason: `The picture is too large to start a video. Use one under ${megabytes} MB.` };
  }
  return { kind: "ok", image: { body: stored.body, contentType } };
}

function mediumOf(config: ConnectedGenerator, image: Candidate | null): PromptMedium {
  if (config.kind !== "runway") return "image";
  return image === null ? "video" : "video_from_picture";
}

async function generated(deps: AdJobDeps, payload: AdGeneratePayload): Promise<AdGenerateResult> {
  const config = await mediaGeneratorConfig(deps.db);
  if (config.kind === "none") return { kind: "off" };
  const at = deps.now();
  const allowance = generateAllowance(config, await generationUsage(deps.db, { clientId: payload.clientId, at }));
  if (allowance.kind !== "allowed") return allowance;
  const [draft, actor] = await Promise.all([adDraftById(deps.db, payload), actorOf(deps.db, payload.userId)]);
  if (draft === null || actor === undefined) return { kind: "failed", reason: "The draft no longer exists." };
  const room = await draftAssetRoom(deps.db, payload);
  if (room < 1) return { kind: "failed", reason: "This draft holds the most visuals it can. Start a new draft." };
  const start = await startPicture(deps, { config, payload, draft });
  if (start.kind === "refused") return { kind: "failed", reason: start.reason };
  const input = await writerInput(deps, payload.clientId, draft);
  const secret = await deps.secret(config.secret_ref).then(
    (value) => value?.trim() ?? "",
    (error: unknown) => {
      deps.logger.warn("generator credential unreadable", { ref: config.secret_ref, error: reason(error) });
      return null;
    },
  );
  if (secret === null) {
    return { kind: "failed", reason: `The generator credential ${config.secret_ref} cannot be read. Seal it again.` };
  }
  if (secret === "") return { kind: "failed", reason: `The generator credential ${config.secret_ref} is not stored.` };
  try {
    const prompt = await deps.writer.writePrompt({
      ...input,
      note: payload.note,
      medium: mediumOf(config, start.image),
    });
    const check = checkPrompt(prompt, input.competitors);
    if (check.kind === "refused") return check;
    const generator = mediaGenerator(config, { secret, fetch: deps.fetch, sleep: deps.sleep, now: Date.now });
    const candidates = await generator.generate({
      prompt,
      count: Math.min(allowance.candidates, room),
      startImage: start.image,
    });
    const assets = await Promise.all(
      candidates.map(async (candidate) => {
        const id = randomUUID();
        const storageRef = adAssetKey({ clientId: payload.clientId, assetId: id, contentType: candidate.contentType });
        await deps.store.put(storageRef, candidate);
        return {
          origin: "generated" as const,
          id,
          kind: candidate.contentType.startsWith("video/") ? ("video" as const) : ("image" as const),
          storageRef,
          generatorKind: config.kind,
          model: generator.model,
          prompt,
          costPaise: config.cost_per_generation_paise,
        };
      }),
    );
    const saved = await insertAdAssets(deps.db, {
      clientId: payload.clientId,
      draftId: payload.draftId,
      actor,
      assets,
      cap: { config, at },
    });
    return savedOutcome(saved, assets.length);
  } catch (error) {
    deps.logger.warn("ad generation failed", {
      client: payload.clientId,
      draft: payload.draftId,
      error: reason(error),
    });
    const shown = error instanceof GeneratorError ? error.shown : null;
    return {
      kind: "failed",
      reason: shown ?? "The generator did not return a visual. Nothing was counted. Try again.",
    };
  }
}

function problemOf(result: AdGenerateResult): string | null {
  switch (result.kind) {
    case "generated":
      return null;
    case "off":
      return "No generator is connected for this install.";
    case "capped":
    case "refused":
    case "failed":
      return result.reason;
    default: {
      const unreachable: never = result;
      return unreachable;
    }
  }
}

const REPLACED: AdGenerateResult = { kind: "failed", reason: "A newer request replaced this one." };

export async function runAdGenerate(deps: AdJobDeps, payload: AdGeneratePayload): Promise<AdGenerateResult> {
  const requestId = payload.requestId ?? (await startVisual(deps.db, payload));
  if (requestId === null) return REPLACED;
  const request = { clientId: payload.clientId, draftId: payload.draftId, requestId };
  if (!(await claimVisual(deps.db, request))) return REPLACED;
  try {
    const result = await generated(deps, payload);
    await endVisual(deps.db, { ...request, error: problemOf(result) });
    return result;
  } catch (error) {
    await endVisual(deps.db, { ...request, error: "The visual could not be made. Try again in a minute." });
    throw error;
  }
}
