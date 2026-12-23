import { crc32, deflateSync } from "node:zlib";
import { LIMITS } from "@citeladder/core";
import { describe, expect, it } from "vitest";
import { logoType } from "./logo";

const JPEG = Buffer.from(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABsSFBcUERsXFhceHBsgKEIrKCUlKFE6PTBCYFVlZF9VXVtqeJmBanGQc1tdhbWGkJ6jq62rZ4C8ybqmx5moq6T/2wBDARweHigjKE4rK06kbl1upKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKT/wAARCAACAAQDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDnqKKK9Ig//9k=",
  "base64",
);

function chunk(type: string, body: Buffer): Buffer {
  const named = Buffer.concat([Buffer.from(type, "latin1"), body]);
  const framed = Buffer.alloc(named.length + 8);
  framed.writeUInt32BE(body.length, 0);
  named.copy(framed, 4);
  framed.writeUInt32BE(crc32(named), framed.length - 4);
  return framed;
}

function png(width: number, height: number): Buffer {
  const header = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 0, 0, 0, 0]);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  const pixels = deflateSync(Buffer.alloc((width + 1) * height));
  const signature = Buffer.from("89504e470d0a1a0a", "hex");
  return Buffer.concat([signature, chunk("IHDR", header), chunk("IDAT", pixels), chunk("IEND", Buffer.alloc(0))]);
}

describe("logoType", () => {
  it("reads the type from the bytes, not from a name", () => {
    expect(logoType(png(300, 80))).toBe("image/png");
    expect(logoType(JPEG)).toBe("image/jpeg");
    expect(logoType(Buffer.from("<svg onload='alert(1)'/>"))).toBeNull();
    expect(logoType(Buffer.alloc(0))).toBeNull();
  });

  it("refuses a PNG too large to draw and a file over the limit", () => {
    expect(logoType(png(LIMITS.agencyLogoPixels + 1, 10))).toBeNull();
    expect(logoType(png(0, 10))).toBeNull();
    expect(logoType(Buffer.concat([png(10, 10), Buffer.alloc(LIMITS.agencyLogoBytes)]))).toBeNull();
  });

  it("refuses pictures that are cut short or damaged", () => {
    const whole = png(300, 80);
    const damaged = Buffer.from(whole);
    damaged.writeUInt8(damaged.readUInt8(45) ^ 0xff, 45);
    expect(logoType(whole.subarray(0, whole.length - 20))).toBeNull();
    expect(logoType(damaged)).toBeNull();
    expect(logoType(Buffer.from("ffd8ff", "hex"))).toBeNull();
    expect(logoType(JPEG.subarray(0, JPEG.length - 2))).toBeNull();
    expect(logoType(JPEG.subarray(0, 40))).toBeNull();
  });
});
