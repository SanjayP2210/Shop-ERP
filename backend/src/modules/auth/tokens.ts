import { createHash, randomBytes } from "node:crypto";

/** 256 random bits: 43 characters that are safe in cookies and links. */
export const createToken = (): string => randomBytes(32).toString("base64url");

/** Tokens are random, so a fast unsalted hash is enough. Passwords use Argon2id instead. */
export const hashToken = (token: string): string => createHash("sha256").update(token).digest("hex");
