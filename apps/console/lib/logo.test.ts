import { LIMITS } from "@citeladder/core";
import { describe, expect, it } from "vitest";
import { logoType } from "./logo";

function png(width: number, height: number): Buffer {
  const bytes = Buffer.alloc(40);
  Buffer.from("89504e470d0a1a0a", "hex").copy(bytes);
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}

describe("logoType", () => {
  it("reads the type from the bytes, not from a name", () => {
    expect(logoType(png(300, 80))).toBe("image/png");
    expect(logoType(Buffer.from("ffd8ffe000104a464946", "hex"))).toBe("image/jpeg");
    expect(logoType(Buffer.from("<svg onload='alert(1)'/>"))).toBeNull();
    expect(logoType(Buffer.alloc(0))).toBeNull();
  });

  it("refuses a PNG too large to draw and a file over the limit", () => {
    expect(logoType(png(LIMITS.agencyLogoPixels + 1, 10))).toBeNull();
    expect(logoType(png(0, 10))).toBeNull();
    expect(logoType(Buffer.concat([png(10, 10), Buffer.alloc(LIMITS.agencyLogoBytes)]))).toBeNull();
  });
});
