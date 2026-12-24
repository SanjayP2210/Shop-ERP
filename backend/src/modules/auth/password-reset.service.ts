import { BadRequestException, Injectable, Logger } from "@nestjs/common";
import { userByIdentifier } from "../../common/identifier.ts";
import { Environment } from "../../config/environment.ts";
import { DatabaseService } from "../../database/database.service.ts";
import { PasswordService } from "./password.service.ts";
import { SessionService } from "./session.service.ts";
import { createToken, hashToken } from "./tokens.ts";

/**
 * Password reset without its delivery. No endpoint uses it until there is a channel, such as
 * email, to send the token. See docs/architecture/authentication.md before adding one.
 */
@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly environment: Environment,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
  ) {}

  /**
   * Creates a token that replaces the user's earlier one. Send it only to the address or number
   * on the account, and never reveal to the requester whether there was an account.
   */
  async issue(identifier: string): Promise<{ userId: string; token: string } | undefined> {
    const user = await this.database.unscoped.user.findFirst({
      where: { ...userByIdentifier(identifier), status: "ACTIVE", credential: { isNot: null } },
      select: { id: true },
    });
    if (!user) return undefined;

    const token = createToken();
    const values = {
      tokenHash: hashToken(token),
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + this.environment.PASSWORD_RESET_EXPIRES_IN * 1_000),
    };
    await this.database.unscoped.passwordResetToken.upsert({
      where: { userId: user.id },
      create: { userId: user.id, ...values },
      update: values,
    });
    return { userId: user.id, token };
  }

  /** Sets a new password, once per token, and ends every session of the user. */
  async redeem(token: string, newPassword: string): Promise<void> {
    const invalid = new BadRequestException({
      code: "RESET_TOKEN_INVALID",
      message: "The password reset link is invalid or has expired",
    });
    const tokenHash = hashToken(token);
    const reset = await this.database.unscoped.passwordResetToken.findUnique({
      where: { tokenHash, expiresAt: { gt: new Date() }, user: { status: "ACTIVE" } },
      select: { userId: true, user: { select: { email: true, phone: true } } },
    });
    if (!reset) throw invalid;
    const { userId, user } = reset;
    this.passwords.assertAcceptable(newPassword, user);

    const passwordHash = await this.passwords.hash(newPassword);
    await this.database.unscoped.$transaction(async (tx) => {
      // The credential first, in the same order as a password change, so that the two cannot deadlock.
      await tx.userCredential.update({ where: { userId }, data: { passwordHash } });
      const { count } = await tx.passwordResetToken.deleteMany({ where: { tokenHash } });
      if (count === 0) throw invalid; // Used or cancelled in the meantime. Undoes the update.
      await this.sessions.revokeAll(userId, { tx });
    });
    this.logger.log(`Password reset: user ${userId}`);
  }
}
