import { describe, expect, it } from "@jest/globals";
import { QR_IMAGE_MAX_BYTES, qrImageType } from "./qr-image.ts";

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

describe("qrImageType", () => {
  it("tells the type from the content", () => {
    expect(qrImageType(Buffer.from([...PNG, 0]))).toBe("image/png");
    expect(qrImageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
  });

  it.each([
    ["no body", undefined],
    ["JSON", {}],
    ["nothing", Buffer.alloc(0)],
    ["an SVG", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>')],
    ["a cut signature", Buffer.from(PNG.slice(0, 7))],
    ["a large image", Buffer.concat([Buffer.from(PNG), Buffer.alloc(QR_IMAGE_MAX_BYTES)])],
  ])("refuses %s", (_what, body) => {
    expect(() => qrImageType(body)).toThrow("PNG or JPEG");
  });
});
