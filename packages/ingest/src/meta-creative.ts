import { z } from "zod";

const words = z.string().nullish().catch(null);
const texts = z
  .array(z.object({ text: z.string() }))
  .nullish()
  .catch(null);
const storySpecSchema = z.object({
  link_data: z
    .object({ message: words, name: words, child_attachments: z.array(z.object({})).nullish().catch(null) })
    .nullish()
    .catch(null),
  video_data: z.object({ message: words, title: words }).nullish().catch(null),
  photo_data: z.object({ caption: words }).nullish().catch(null),
});
const feedSpecSchema = z.object({
  ad_formats: z.array(z.string()).nullish().catch(null),
  bodies: texts,
  titles: texts,
});

export const metaCreativeContentShape = {
  object_type: z.string().nullable().default(null),
  title: z.string().nullable().default(null),
  body: z.string().nullable().default(null),
  object_story_spec: storySpecSchema.nullable().default(null).catch(null),
  asset_feed_spec: feedSpecSchema.nullable().default(null).catch(null),
};

export type MetaCreativeContent = z.output<z.ZodObject<typeof metaCreativeContentShape>>;

export type CreativeContent = {
  readonly format: string;
  readonly title: string | null;
  readonly body: string | null;
};

const FORMAT_WORDS = new Map<string, string>([
  ["VIDEO", "Video"],
  ["PHOTO", "Image"],
  ["SHARE", "Link post"],
  ["STATUS", "Text post"],
  ["SINGLE_IMAGE", "Image"],
  ["SINGLE_VIDEO", "Video"],
  ["CAROUSEL", "Carousel"],
  ["CAROUSEL_IMAGE", "Carousel"],
  ["CAROUSEL_VIDEO", "Carousel"],
]);

function formatOf(creative: MetaCreativeContent): string {
  const { object_type: type, object_story_spec: story, asset_feed_spec: feed } = creative;
  if (feed !== null) {
    const formats = new Set((feed.ad_formats ?? []).map((format) => FORMAT_WORDS.get(format) ?? "Dynamic"));
    const [only] = formats;
    return formats.size === 1 && only !== undefined ? only : "Dynamic";
  }
  if (story?.video_data) return "Video";
  if (story?.photo_data) return "Image";
  if (story?.link_data) return (story.link_data.child_attachments ?? []).length > 1 ? "Carousel" : "Image";
  if (type === null) return "Ad";
  return FORMAT_WORDS.get(type.toUpperCase()) ?? type.toLowerCase();
}

function filled(...candidates: readonly (string | null | undefined)[]): string | null {
  return candidates.find((text) => (text?.trim() ?? "") !== "")?.trim() ?? null;
}

export function metaCreativeContent(creative: MetaCreativeContent): CreativeContent {
  const { object_story_spec: story, asset_feed_spec: feed } = creative;
  const format = formatOf(creative);
  const bodies = feed?.bodies ?? [];
  const titles = feed?.titles ?? [];
  if (bodies.length > 1 || titles.length > 1) return { format, title: null, body: null };
  return {
    format,
    title: filled(creative.title, story?.link_data?.name, story?.video_data?.title, titles[0]?.text),
    body: filled(
      creative.body,
      story?.link_data?.message,
      story?.video_data?.message,
      story?.photo_data?.caption,
      bodies[0]?.text,
    ),
  };
}
