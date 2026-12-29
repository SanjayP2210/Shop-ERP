import { BadRequestException } from "@nestjs/common";
import { promisify } from "node:util";
import { crc32, inflate } from "node:zlib";

/** The largest image that is accepted. The database has the same limit. */
export const QR_IMAGE_MAX_BYTES = 512 * 1024;
/** Enough for a screenshot of any phone. A small file can hold far more, which would block the devices that show it. */
export const QR_IMAGE_MAX_SIDE = 4000;
export const QR_IMAGE_MAX_PIXELS = 5_000_000;
export const QR_IMAGE_TYPES = ["image/png", "image/jpeg"] as const;
export type QrImageType = (typeof QR_IMAGE_TYPES)[number];

interface Size {
  width: number;
  height: number;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_SIGNATURE = Buffer.from([0xff, 0xd8, 0xff]);

/**
 * What an uploaded image really is, from its content. What the client says it is does not count, and anything but the
 * two types is refused: an SVG, for example, can contain scripts.
 *
 * The image has to be complete, because an invoice keeps it for good: a PNG is decompressed as a whole, and a JPEG is
 * followed to its end.
 */
export async function checkQrImage(body: unknown): Promise<QrImageType> {
  if (!Buffer.isBuffer(body) || body.byteLength > QR_IMAGE_MAX_BYTES) throw notAnImage();
  // Certainly bytes from here on, also for CodeQL, which does not know the check above.
  const image = Buffer.from(body);
  if (startsWith(image, PNG_SIGNATURE)) {
    await checkPng(image);
    return "image/png";
  }
  if (startsWith(image, JPEG_SIGNATURE)) {
    checkJpeg(image);
    return "image/jpeg";
  }
  throw notAnImage();
}

const startsWith = (body: Buffer, signature: Buffer) => body.subarray(0, signature.length).equals(signature);

const refuse = (message: string) =>
  new BadRequestException({ code: "IMAGE_NOT_VALID", message, errors: [{ field: "qrImage", message }] });
const notAnImage = () => refuse("Upload the QR code as a PNG or JPEG image of at most 512 KB");
const damaged = () => refuse("The image of the QR code is damaged or incomplete. Save or download it again");

function checkSize({ width, height }: Size): void {
  if (width === 0 || height === 0) throw damaged();
  if (Math.max(width, height) > QR_IMAGE_MAX_SIDE || width * height > QR_IMAGE_MAX_PIXELS) {
    throw refuse(
      `The image has too many pixels (${width} x ${height}). Cut out the QR code, or make the image smaller`,
    );
  }
}

/** Channels and allowed bit depths of each PNG colour type. */
const PNG_COLOURS: Record<number, { channels: number; depths: readonly number[] }> = {
  0: { channels: 1, depths: [1, 2, 4, 8, 16] },
  2: { channels: 3, depths: [8, 16] },
  3: { channels: 1, depths: [1, 2, 4, 8] },
  4: { channels: 2, depths: [8, 16] },
  6: { channels: 4, depths: [8, 16] },
};
const PNG_PALETTE = 3;
/** The seven passes of an interlaced PNG: first column and row, and the steps from there. */
const ADAM7 = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
] as const;

async function checkPng(image: Buffer): Promise<void> {
  const chunks = pngChunks(image);
  const header = chunks[0]!;
  if (header.type !== "IHDR" || header.data.length !== 13) throw damaged();
  const [width, height] = [header.data.readUInt32BE(0), header.data.readUInt32BE(4)];
  const [depth, colourType, compression, filter, interlace] = header.data.subarray(8);
  const colour = PNG_COLOURS[colourType!];
  if (!colour?.depths.includes(depth!) || compression !== 0 || filter !== 0 || interlace! > 1) throw damaged();
  if (colourType === PNG_PALETTE && !chunks.some(({ type }) => type === "PLTE")) throw damaged();
  // Before anything is decompressed.
  checkSize({ width, height });

  const passes: Size[] = interlace
    ? ADAM7.map(([x, y, stepX, stepY]) => ({
        width: Math.ceil((width - x) / stepX),
        height: Math.ceil((height - y) / stepY),
      })).filter((pass) => pass.width > 0 && pass.height > 0)
    : [{ width, height }];
  // Each row starts with a byte that names its filter.
  const rowBytes = (pass: Size) => 1 + Math.ceil((pass.width * colour.channels * depth!) / 8);
  const expected = passes.reduce((sum, pass) => sum + pass.height * rowBytes(pass), 0);
  const packed = Buffer.concat(chunks.filter(({ type }) => type === "IDAT").map(({ data }) => data));
  const pixels = await promisify<Buffer, { maxOutputLength: number }, Buffer>(inflate)(packed, {
    maxOutputLength: expected,
  }).catch(() => undefined);
  if (pixels?.length !== expected) throw damaged();
  let row = 0;
  for (const pass of passes) {
    for (let index = 0; index < pass.height; index++, row += rowBytes(pass)) if (pixels[row]! > 4) throw damaged();
  }
}

/** Up to the end mark, which a cut file does not have. */
function pngChunks(image: Buffer): { type: string; data: Buffer }[] {
  const chunks = [];
  let start = PNG_SIGNATURE.length;
  while (start + 12 <= image.length) {
    const end = start + 12 + image.readUInt32BE(start);
    if (end > image.length || crc32(image.subarray(start + 4, end - 4)) !== image.readUInt32BE(end - 4)) break;
    const type = image.toString("latin1", start + 4, start + 8);
    chunks.push({ type, data: image.subarray(start + 8, end - 4) });
    if (type === "IEND") return chunks;
    start = end;
  }
  throw damaged();
}

const JPEG = { end: 0xd9, scan: 0xda, huffman: 0xc4, quantization: 0xdb };
/** Baseline, extended and progressive: what browsers show. */
const JPEG_FRAMES = [0xc0, 0xc1, 0xc2];
/** Between the parts of a scan. */
const isRestart = (marker: number) => marker >= 0xd0 && marker <= 0xd7;

function checkJpeg(image: Buffer): void {
  const seen = new Set<number>();
  let position = 2;
  while (position + 4 <= image.length || image[position + 1] === JPEG.end) {
    if (image[position] !== 0xff) break;
    const marker = image[position + 1]!;
    if (marker === 0xff) {
      // Padding.
      position++;
      continue;
    }
    if (marker === JPEG.end) {
      if (!seen.has(JPEG.scan)) break;
      return;
    }
    const length = image.readUInt16BE(position + 2);
    const segment = image.subarray(position + 4, position + 2 + length);
    position += 2 + length;
    if (length < 2 || position > image.length) break;
    if (JPEG_FRAMES.includes(marker)) {
      if (segment.length < 6 || segment[0] !== 8 || ![1, 3, 4].includes(segment[5]!)) break;
      checkSize({ height: segment.readUInt16BE(1), width: segment.readUInt16BE(3) });
      seen.add(JPEG_FRAMES[0]!);
    } else {
      seen.add(marker);
    }
    if (marker !== JPEG.scan) continue;
    if (![JPEG_FRAMES[0]!, JPEG.huffman, JPEG.quantization].every((needed) => seen.has(needed))) break;
    const start = position;
    // In the pixels, FF is followed by 00. Anything else is the next marker.
    while (position < image.length) {
      if (image[position] === 0xff && image[position + 1] !== 0 && !isRestart(image[position + 1]!)) break;
      position++;
    }
    if (position === start) break;
  }
  throw damaged();
}
