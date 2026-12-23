import { describe, expect, it } from "vitest";
import { z } from "zod";
import { metaCreativeContent, metaCreativeContentShape } from "./meta-creative.ts";

const read = (raw: unknown) => metaCreativeContent(z.object(metaCreativeContentShape).parse(raw));

describe("metaCreativeContent", () => {
  it("tells a carousel from a single image, which Meta both calls SHARE", () => {
    const link = { message: "Soft cotton", name: "Sleep cooler" };
    expect(read({ object_type: "SHARE", object_story_spec: { link_data: link } })).toEqual({
      format: "Image",
      title: "Sleep cooler",
      body: "Soft cotton",
    });
    const cards = [{ link: "https://shop.example/a" }, { link: "https://shop.example/b" }];
    expect(
      read({ object_type: "SHARE", object_story_spec: { link_data: { ...link, child_attachments: cards } } }).format,
    ).toBe("Carousel");
    expect(read({ object_type: "SHARE" })).toEqual({ format: "Link post", title: null, body: null });
  });

  it("reads a video's own message, since Meta leaves the body of a video post empty", () => {
    const video_data = { message: "Watch the unboxing", title: "Gift box" };
    expect(read({ object_type: "VIDEO", title: "", object_story_spec: { video_data } })).toEqual({
      format: "Video",
      title: "Gift box",
      body: "Watch the unboxing",
    });
  });

  it("does not guess which text or format a dynamic ad showed", () => {
    const texts = (...all: readonly string[]) => all.map((text) => ({ text }));
    const feed = (bodies: readonly string[], ad_formats: readonly string[]) =>
      read({ object_type: "SHARE", body: "First", asset_feed_spec: { bodies: texts(...bodies), ad_formats } });
    expect(feed(["First", "Second"], ["AUTOMATIC_FORMAT"])).toEqual({ format: "Dynamic", title: null, body: null });
    expect(feed(["First"], ["SINGLE_VIDEO"])).toEqual({ format: "Video", title: null, body: "First" });
  });

  it("keeps an ad whose creative has an unexpected shape", () => {
    expect(read({ object_type: "PHOTO", object_story_spec: "gone", asset_feed_spec: 4 }).format).toBe("Image");
  });
});
