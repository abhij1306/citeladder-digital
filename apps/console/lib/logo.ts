import { LIMITS, type LogoType } from "@citeladder/core";

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_SIGNATURE = Buffer.from([0xff, 0xd8, 0xff]);
const PNG_HEADER_BYTES = 33;
const PNG_WIDTH_AT = 16;
const PNG_HEIGHT_AT = 20;

function drawable(side: number): boolean {
  return side > 0 && side <= LIMITS.agencyLogoPixels;
}

export function logoType(bytes: Buffer): LogoType | null {
  if (bytes.length > LIMITS.agencyLogoBytes) return null;
  if (bytes.subarray(0, JPEG_SIGNATURE.length).equals(JPEG_SIGNATURE)) return "image/jpeg";
  if (bytes.length < PNG_HEADER_BYTES || !bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) return null;
  const sized = drawable(bytes.readUInt32BE(PNG_WIDTH_AT)) && drawable(bytes.readUInt32BE(PNG_HEIGHT_AT));
  return sized ? "image/png" : null;
}
