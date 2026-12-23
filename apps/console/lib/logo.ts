import { crc32, inflateSync } from "node:zlib";
import { LIMITS, type LogoType } from "@citeladder/core";

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_CHUNK_EXTRA = 12;
const PNG_MAX_PIXEL_BYTES = 8;
const JPEG_START = Buffer.from([0xff, 0xd8, 0xff]);
const JPEG_END = Buffer.from([0xff, 0xd9]);
const JPEG_SCAN = 0xda;
const JPEG_NOT_FRAMES: ReadonlySet<number> = new Set([0xc4, 0xc8, 0xcc]);
const JPEG_FRAME_BYTES = 9;

type Size = { readonly width: number; readonly height: number };
type Chunk = { readonly type: string; readonly body: Buffer };

function drawable({ width, height }: Size): boolean {
  return Math.min(width, height) > 0 && Math.max(width, height) <= LIMITS.agencyLogoPixels;
}

function pngChunks(bytes: Buffer): Chunk[] | null {
  const chunks: Chunk[] = [];
  let at = PNG_SIGNATURE.length;
  while (at + PNG_CHUNK_EXTRA <= bytes.length) {
    const end = at + PNG_CHUNK_EXTRA + bytes.readUInt32BE(at);
    if (end > bytes.length || crc32(bytes.subarray(at + 4, end - 4)) !== bytes.readUInt32BE(end - 4)) return null;
    const chunk = { type: bytes.toString("latin1", at + 4, at + 8), body: bytes.subarray(at + 8, end - 4) };
    chunks.push(chunk);
    if (chunk.type === "IEND") return chunks;
    at = end;
  }
  return null;
}

function inflates(data: Buffer, maxOutputLength: number): boolean {
  try {
    return inflateSync(data, { maxOutputLength }).length > 0;
  } catch {
    return false;
  }
}

function wholePng(bytes: Buffer): boolean {
  const chunks = pngChunks(bytes);
  const header = chunks?.[0];
  if (chunks === null || header?.type !== "IHDR" || header.body.length < PNG_MAX_PIXEL_BYTES) return false;
  const size = { width: header.body.readUInt32BE(0), height: header.body.readUInt32BE(4) };
  if (!drawable(size)) return false;
  const pixels = Buffer.concat(chunks.flatMap(({ type, body }) => (type === "IDAT" ? [body] : [])));
  return inflates(pixels, size.height * (size.width + 1) * PNG_MAX_PIXEL_BYTES);
}

function wholeJpeg(bytes: Buffer): boolean {
  let size: Size | null = null;
  let at = 2;
  while (at + JPEG_FRAME_BYTES <= bytes.length && bytes[at] === 0xff) {
    const marker = bytes.readUInt8(at + 1);
    if (marker === JPEG_SCAN) return size !== null && drawable(size) && bytes.lastIndexOf(JPEG_END) > at;
    if (marker >= 0xc0 && marker <= 0xcf && !JPEG_NOT_FRAMES.has(marker)) {
      size = { height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) };
    }
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  return false;
}

export function logoType(bytes: Buffer): LogoType | null {
  if (bytes.length > LIMITS.agencyLogoBytes) return null;
  if (bytes.subarray(0, JPEG_START.length).equals(JPEG_START)) return wholeJpeg(bytes) ? "image/jpeg" : null;
  if (bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) return wholePng(bytes) ? "image/png" : null;
  return null;
}
