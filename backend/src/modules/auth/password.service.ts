import { randomBytes } from "node:crypto";
import { BadRequestException, Injectable } from "@nestjs/common";
import { hash, verify } from "@node-rs/argon2";

/** From security-architecture.md. The library's default algorithm is Argon2id, with a random salt. */
const ARGON2_OPTIONS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 };

const MIN_LENGTH = 12;
/** Also bounds the work an unauthenticated request can cause. */
export const PASSWORD_MAX_LENGTH = 128;

/** Common passwords that are long enough to pass the length rule. Compared in lower case. */
const COMMON_PASSWORDS = new Set([
  "1234567890ab",
  "123456789012",
  "1234567890123",
  "123456789abc",
  "1q2w3e4r5t6y",
  "1qaz2wsx3edc",
  "abcdefghijkl",
  "admin1234567",
  "administrator",
  "changeme1234",
  "iloveyou1234",
  "letmein12345",
  "password1234",
  "password12345",
  "password@123",
  "password@1234",
  "passwordpassword",
  "qwerty123456",
  "qwertyuiop12",
  "qwertyuiop123",
  "welcome12345",
  "welcome@1234",
]);

export function passwordError(field: string, message: string): BadRequestException {
  return new BadRequestException({
    code: "VALIDATION_FAILED",
    message: "Validation failed",
    errors: [{ field, message }],
  });
}

@Injectable()
export class PasswordService {
  /** Verified when there is no account, so that the response time does not reveal it. */
  private readonly decoy = hash(randomBytes(32), ARGON2_OPTIONS);

  async hash(password: string): Promise<string> {
    return hash(password.normalize("NFKC"), ARGON2_OPTIONS);
  }

  /** Takes as long without a hash as with one, and is then false. */
  async verify(password: string, passwordHash: string | undefined): Promise<boolean> {
    const matches = await verify(passwordHash ?? (await this.decoy), password.normalize("NFKC"));
    return matches && passwordHash !== undefined;
  }

  /** Throws a validation error for `newPassword` if the password is too easy to guess. */
  assertAcceptable(
    password: string,
    user: { email: string | null; phone: string | null },
    minLength: number = MIN_LENGTH,
  ): void {
    const length = [...password].length;
    if (length < minLength || length > PASSWORD_MAX_LENGTH) {
      throw passwordError("newPassword", `newPassword must have ${minLength} to ${PASSWORD_MAX_LENGTH} characters`);
    }
    const lower = password.toLowerCase();
    const personal = [user.email?.split("@", 1)[0] ?? "", user.phone ?? ""].filter((value) => value.length >= 4);
    if (COMMON_PASSWORDS.has(lower) || new Set(lower).size < 4 || personal.some((value) => lower.includes(value))) {
      throw passwordError("newPassword", "newPassword is too easy to guess");
    }
  }
}
