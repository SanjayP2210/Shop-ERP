import { BadRequestException, ConflictException } from "@nestjs/common";

/** `400` with a code, for one field that a rule refuses. */
export const invalid = (code: string, field: string, message: string) =>
  new BadRequestException({ code, message, errors: [{ field, message }] });

/** `409` with a code, for one field that does not fit what is already saved. */
export const conflict = (code: string, field: string, message: string) =>
  new ConflictException({ code, message, errors: [{ field, message }] });
