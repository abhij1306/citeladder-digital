import { LIMITS } from "@citeladder/core";
import { z } from "zod";
import { accountPath, numericId, postNode, readNode, uploadOnce, type MetaAdsConfig } from "./adapter.ts";

export type LoadBytes = () => Promise<Uint8Array>;

export type AdMedia =
  | { readonly kind: "image"; readonly key: string; readonly image: LoadBytes }
  | {
      readonly kind: "video";
      readonly key: string;
      readonly video: LoadBytes;
      readonly contentType: string;
      readonly cover: LoadBytes;
      readonly uploadedId: string | null;
    };

export type AdVideo = Extract<AdMedia, { kind: "video" }>;

export type UploadedVideo = { readonly mediaKey: string; readonly videoId: string };

export type MediaRefs =
  | { readonly kind: "image"; readonly imageHash: string }
  | { readonly kind: "video"; readonly videoId: string; readonly coverHash: string };

export type VideoState =
  | { readonly kind: "ready"; readonly videoId: string }
  | { readonly kind: "processing"; readonly videoId: string }
  | { readonly kind: "broken"; readonly videoId: string; readonly status: string };

const imageSchema = z.object({ images: z.record(z.string(), z.object({ hash: z.string().min(1) })) });
const createdSchema = z.object({ id: numericId });
const videoSchema = z.object({ id: numericId, status: z.object({ video_status: z.string() }) });

export async function uploadImage(
  cfg: MetaAdsConfig,
  input: { readonly image: LoadBytes; readonly idempotencyKey: string },
): Promise<string> {
  const uploaded = imageSchema.parse(
    await postNode(cfg, {
      path: accountPath(cfg, "adimages"),
      body: { bytes: Buffer.from(await input.image()).toString("base64") },
      idempotencyKey: input.idempotencyKey,
    }),
  );
  const [first] = Object.values(uploaded.images);
  if (first === undefined) throw new Error("Meta returned no image hash");
  return first.hash;
}

async function uploadVideo(cfg: MetaAdsConfig, media: AdVideo): Promise<string> {
  const form = new FormData();
  form.set("name", `cl-${media.key}`);
  form.set("source", new Blob([Buffer.from(await media.video())], { type: media.contentType }), `cl-${media.key}`);
  return createdSchema.parse(await uploadOnce(cfg, { path: accountPath(cfg, "advideos"), form })).id;
}

async function videoStatus(cfg: MetaAdsConfig, videoId: string): Promise<string | null> {
  const video = await readNode(cfg, { id: videoId, fields: "id,status", schema: videoSchema });
  return video?.status.video_status ?? null;
}

function stateOf(videoId: string, status: string): VideoState {
  if (status === "ready") return { kind: "ready", videoId };
  return status === "processing" ? { kind: "processing", videoId } : { kind: "broken", videoId, status };
}

async function settled(cfg: MetaAdsConfig, videoId: string): Promise<VideoState> {
  const poll = async (left: number): Promise<VideoState> => {
    const state = stateOf(videoId, (await videoStatus(cfg, videoId)) ?? "missing");
    if (state.kind !== "processing" || left <= 1) return state;
    await cfg.http.retry.sleep(LIMITS.metaVideoPollMs);
    return poll(left - 1);
  };
  return poll(LIMITS.metaVideoPolls);
}

export async function placeVideo(
  cfg: MetaAdsConfig,
  input: { readonly media: AdVideo; readonly onUploaded: (video: UploadedVideo) => Promise<void> },
): Promise<VideoState> {
  const { media } = input;
  const known = media.uploadedId;
  if (known !== null && (await videoStatus(cfg, known)) !== null) return settled(cfg, known);
  const videoId = await uploadVideo(cfg, media);
  await input.onUploaded({ mediaKey: media.key, videoId });
  return settled(cfg, videoId);
}
