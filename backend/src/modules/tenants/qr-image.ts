import { BadRequestException } from "@nestjs/common";

/** The largest image that is accepted. The database has the same limit. */
export const QR_IMAGE_MAX_BYTES = 512 * 1024;
export const QR_IMAGE_TYPES = ["image/png", "image/jpeg"] as const;
export type QrImageType = (typeof QR_IMAGE_TYPES)[number];

const SIGNATURES: Record<QrImageType, readonly number[]> = {
  "image/png": [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  "image/jpeg": [0xff, 0xd8, 0xff],
};

/**
 * What an uploaded image really is, from its first bytes. What the client says it is does not count, and anything
 * but the two types is refused: an SVG, for example, can contain scripts.
 */
export function qrImageType(body: unknown): QrImageType {
  if (!Buffer.isBuffer(body) || body.byteLength === 0 || body.byteLength > QR_IMAGE_MAX_BYTES) throw notAnImage();
  const type = QR_IMAGE_TYPES.find((name) => SIGNATURES[name].every((byte, index) => body[index] === byte));
  if (!type) throw notAnImage();
  return type;
}

const notAnImage = () => {
  const message = "Upload the QR code as a PNG or JPEG image of at most 512 KB";
  return new BadRequestException({ code: "IMAGE_NOT_VALID", message, errors: [{ field: "qrImage", message }] });
};
