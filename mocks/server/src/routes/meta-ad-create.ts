import { createHash } from "node:crypto";
import type { Context, Hono } from "hono";
import { z } from "zod";
import type { MockDataset } from "../dataset.ts";
import { jsonText, readParams } from "../platform.ts";
import type { MockStore } from "../store.ts";

type Meta = MockDataset["meta"];
type MetaError = (status: 400, message: string) => { readonly error: Record<string, unknown> };

const numericId = z.string().regex(/^\d{1,30}$/);
const jsonParam = <T extends z.ZodType>(schema: T) =>
  z.union([jsonText, z.record(z.string(), z.unknown())]).pipe(schema);

const imageBody = z.object({ bytes: z.base64().min(1) });

const creativeBody = z.object({
  name: z.string().min(1),
  object_story_spec: jsonParam(
    z.object({
      page_id: numericId,
      link_data: z.object({
        image_hash: z.string().regex(/^[a-f0-9]{32}$/),
        link: z.url({ protocol: /^https?$/ }),
        message: z.string().min(1),
        name: z.string().min(1),
        description: z.string().default(""),
        call_to_action: z.object({ type: z.string().min(1) }).optional(),
      }),
    }),
  ),
});

const adBody = z.object({
  name: z.string().min(1),
  adset_id: numericId,
  creative: jsonParam(z.object({ creative_id: numericId })),
  status: z.enum(["ACTIVE", "PAUSED"]).default("ACTIVE"),
});

type Deps = { readonly store: MockStore; readonly metaError: MetaError; readonly accountOf: (c: Context) => boolean };

function invalid(c: Context, deps: Deps, field: string) {
  return c.json(deps.metaError(400, `Invalid parameter (${field})`), 400);
}

function withMeta(store: MockStore, change: (meta: Meta) => Meta) {
  store.update((state) => ({ ...state, data: { ...state.data, meta: change(state.data.meta) } }));
}

export function adCreationRoutes(app: Hono, deps: Deps): void {
  const { store } = deps;

  app.post("/:version/:node/adimages", async (c) => {
    if (!deps.accountOf(c)) return invalid(c, deps, "ad account");
    const body = imageBody.safeParse(await readParams(c));
    if (!body.success) return invalid(c, deps, "bytes");
    const bytes = Buffer.from(body.data.bytes, "base64");
    const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 32);
    store.update((state) => ({
      ...state,
      adImages: state.adImages.some((image) => image.hash === hash)
        ? state.adImages
        : [...state.adImages, { hash, bytes: bytes.byteLength }],
    }));
    store.record({ method: "POST", path: c.req.path, body: { hash, bytes: bytes.byteLength } });
    return c.json({ images: { bytes: { hash, url: `https://scontent.mock/${hash}.png` } } });
  });

  app.post("/:version/:node/adcreatives", async (c) => {
    if (!deps.accountOf(c)) return invalid(c, deps, "ad account");
    const body = creativeBody.safeParse(await readParams(c));
    if (!body.success) return invalid(c, deps, String(body.error.issues[0]?.path.at(-1) ?? "creative"));
    const link = body.data.object_story_spec.link_data;
    if (!store.state().adImages.some((image) => image.hash === link.image_hash)) {
      return invalid(c, deps, "image_hash");
    }
    const creative = {
      id: store.nextId(),
      name: body.data.name,
      objectType: "SHARE" as const,
      title: link.name,
      body: link.message,
      thumbnailUrl: `https://scontent.mock/${link.image_hash}.png`,
    };
    withMeta(store, (meta) => ({ ...meta, creatives: [...meta.creatives, creative] }));
    store.record({ method: "POST", path: c.req.path, body: body.data });
    return c.json({ id: creative.id });
  });

  app.post("/:version/:node/ads", async (c) => {
    if (!deps.accountOf(c)) return invalid(c, deps, "ad account");
    const body = adBody.safeParse(await readParams(c));
    if (!body.success) return invalid(c, deps, String(body.error.issues[0]?.path[0] ?? "ad"));
    const { meta } = store.state().data;
    const adset = meta.adsets.find((row) => row.id === body.data.adset_id);
    if (adset === undefined) return invalid(c, deps, "adset_id");
    if (!meta.creatives.some((row) => row.id === body.data.creative.creative_id)) {
      return invalid(c, deps, "creative");
    }
    const ad = {
      id: store.nextId(),
      adsetId: adset.id,
      campaignId: adset.campaignId,
      creativeId: body.data.creative.creative_id,
      name: body.data.name,
      status: body.data.status,
      createdTime: store.now().toISOString(),
    };
    withMeta(store, (current) => ({ ...current, ads: [...current.ads, ad] }));
    store.record({ method: "POST", path: c.req.path, body: body.data });
    return c.json({ id: ad.id });
  });
}
