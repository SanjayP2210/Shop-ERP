import { describe, expect, it } from "@jest/globals";
import { deflateSync } from "node:zlib";
import { JPEG, chunk, png } from "../../../test/support/images.ts";
import { QR_IMAGE_MAX_BYTES, checkQrImage } from "./qr-image.ts";

const IMAGE = "PNG or JPEG";
const DAMAGED = "damaged or incomplete";
const PNG = png({ width: 100, height: 100 });
/** Where the header of the only frame of the JPEG starts. */
const FRAME = JPEG.indexOf(Buffer.from([0xff, 0xc0]));
const changed = (image: Buffer, at: number, ...bytes: number[]) => {
  const copy = Buffer.from(image);
  copy.set(bytes, at);
  return copy;
};
/** A PNG with this header and these compressed pixels. */
const custom = (header: number[], packed: Buffer, ...others: Buffer[]) =>
  Buffer.concat([
    PNG.subarray(0, 8),
    chunk("IHDR", Buffer.from(header)),
    ...others,
    chunk("IDAT", packed),
    chunk("IEND", Buffer.alloc(0)),
  ]);

describe("checkQrImage", () => {
  it("tells the type of a complete image from its content", async () => {
    await expect(checkQrImage(PNG)).resolves.toBe("image/png");
    await expect(checkQrImage(JPEG)).resolves.toBe("image/jpeg");
    // Some programs write more behind the end.
    await expect(checkQrImage(Buffer.concat([PNG, Buffer.from("more")]))).resolves.toBe("image/png");
    await expect(checkQrImage(Buffer.concat([JPEG, Buffer.from("more")]))).resolves.toBe("image/jpeg");
  });

  it("knows the ways to store the pixels of a PNG", async () => {
    // The passes of 8 x 8 interlaced pixels have 1, 1, 1, 2, 2, 4 and 4 rows, of 1, 1, 2, 2, 4, 4 and 8 pixels.
    const interlaced = Buffer.alloc(1 * 2 + 1 * 2 + 1 * 3 + 2 * 3 + 2 * 5 + 4 * 5 + 4 * 9);
    await expect(checkQrImage(png({ interlaced: true, pixels: interlaced }))).resolves.toBe("image/png");
    await expect(checkQrImage(png({ interlaced: true, pixels: interlaced.subarray(1) }))).rejects.toThrow(DAMAGED);
    // One bit for each pixel, as many QR codes have. Nine pixels take two bytes.
    const bits = [0, 0, 0, 9, 0, 0, 0, 9, 1, 3, 0, 0, 0];
    const pixels = deflateSync(Buffer.alloc(9 * 3));
    await expect(checkQrImage(custom(bits, pixels, chunk("PLTE", Buffer.alloc(6))))).resolves.toBe("image/png");
    await expect(checkQrImage(custom(bits, pixels))).rejects.toThrow(DAMAGED);
  });

  it.each([
    ["no body", undefined],
    ["JSON", {}],
    ["nothing", Buffer.alloc(0)],
    ["an SVG", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>')],
    ["a cut signature", PNG.subarray(0, 7)],
    ["a large file", Buffer.concat([PNG, Buffer.alloc(QR_IMAGE_MAX_BYTES)])],
  ])("refuses %s", async (_what, body) => {
    await expect(checkQrImage(body)).rejects.toThrow(IMAGE);
  });

  it("refuses an image that was cut anywhere", async () => {
    for (const image of [PNG, JPEG]) {
      for (let length = 8; length < image.length; length++) {
        await expect(checkQrImage(image.subarray(0, length))).rejects.toThrow(DAMAGED);
      }
    }
  });

  it.each([
    ["a changed byte", changed(PNG, 50, PNG[50]! ^ 1)],
    ["too few pixels", png({ pixels: Buffer.alloc(9 * 7) })],
    ["too many pixels", png({ pixels: Buffer.alloc(9 * 9) })],
    ["an unknown filter", png({ pixels: Buffer.alloc(9 * 8, 5) })],
    ["pixels that are not compressed", custom([0, 0, 0, 1, 0, 0, 0, 1, 8, 0, 0, 0, 0], Buffer.from("pixels"))],
    ["an unknown kind of colour", custom([0, 0, 0, 1, 0, 0, 0, 1, 8, 5, 0, 0, 0], deflateSync(Buffer.alloc(2)))],
    ["no width", custom([0, 0, 0, 0, 0, 0, 0, 1, 8, 0, 0, 0, 0], deflateSync(Buffer.alloc(1)))],
    ["no header", Buffer.concat([PNG.subarray(0, 8), chunk("IEND", Buffer.alloc(0))])],
    ["a JPEG without pixels", Buffer.concat([JPEG.subarray(0, 20), Buffer.from([0xff, 0xd9])])],
    ["a kind of JPEG that browsers do not show", changed(JPEG, FRAME + 1, 0xc3)],
    ["a JPEG segment without a length", changed(JPEG, 4, 0, 0)],
  ])("refuses an image with %s", async (_what, image) => {
    await expect(checkQrImage(image)).rejects.toThrow(DAMAGED);
  });

  it("limits the pixels, which a small file can have many of", async () => {
    const tall = png({ width: 1440, height: 3200 });
    await expect(checkQrImage(tall)).resolves.toBe("image/png");
    for (const [width, height] of [
      [11000, 11000],
      [2500, 2001],
      [4001, 1],
    ] as const) {
      const header = Buffer.alloc(13);
      header.writeUInt32BE(width, 0);
      header.writeUInt32BE(height, 4);
      header[8] = 8;
      const packed = deflateSync(Buffer.alloc(1));
      await expect(checkQrImage(custom([...header], packed))).rejects.toThrow(`too many pixels (${width} x ${height})`);
    }
    // Its size, height first.
    const large = changed(JPEG, FRAME + 5, 0x2a, 0xf8, 0x2a, 0xf8);
    await expect(checkQrImage(large)).rejects.toThrow("too many pixels (11000 x 11000)");
  });
});
