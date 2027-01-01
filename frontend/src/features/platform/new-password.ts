import * as z from "zod";

const MIN_LENGTH = 14;
export const NEW_PASSWORD_HINT = `At least ${MIN_LENGTH} characters. A sentence that only you know is easy to remember.`;

/** The server also refuses passwords that are easy to guess. */
export const newPasswordFields = {
  // As typed: spaces count.
  newPassword: z
    .string()
    .min(MIN_LENGTH, `Use at least ${MIN_LENGTH} characters`)
    .max(128, "A password has at most 128 characters"),
  repeated: z.string(),
};

export const isRepeated = ({ newPassword, repeated }: { newPassword: string; repeated: string }) =>
  newPassword === repeated;
export const NOT_REPEATED = { path: ["repeated"], message: "The two passwords are not the same" };
