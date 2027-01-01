import { setTimeout as delay } from "node:timers/promises";
import { BadRequestException, Injectable, Logger, UnauthorizedException } from "@nestjs/common";
import { RateLimiterMemory } from "rate-limiter-flexible";
import { type PlatformAdministratorContext, requestContext } from "../../common/context/request-context.ts";
import type { PlatformRole } from "../../generated/prisma/client.ts";
import { PasswordService, hashToken, passwordError } from "../auth/index.ts";
import { type PlatformAuditEntry, recordPlatformAudit } from "./platform-audit.ts";
import { type PlatformClient, PlatformDatabase } from "./platform-database.ts";
import { lockAdministrator, lockMinutes } from "./platform-lock.ts";
import { PERMISSIONS_OF_ROLE, type PlatformPermission } from "./platform-permissions.ts";
import { type IssuedPlatformSession, PlatformSessionService } from "./platform-session.service.ts";
import { ACCESS_TOKEN_LIFETIME, PlatformTokens } from "./platform-tokens.ts";

/** Longer than for business users, because this account is worth more and the password is all that protects it. */
export const PLATFORM_PASSWORD_MIN_LENGTH = 14;

/** A refused sign-in takes at least this long, so that the time does not tell whether there is such an account. */
const REFUSAL_MS = 400;

export interface PlatformProfile {
  administrator: { id: string; name: string; email: string; role: PlatformRole };
  permissions: readonly PlatformPermission[];
}

export interface PlatformGrant extends PlatformProfile {
  accessToken: string;
  tokenType: "Bearer";
  /** Seconds. */
  expiresIn: number;
}

/** The refresh token goes into a cookie, never into the response body. */
export interface PlatformSignedInResult {
  grant: PlatformGrant;
  refreshToken: string;
  expiresAt: Date;
}

@Injectable()
export class PlatformAuthService {
  private readonly logger = new Logger(PlatformAuthService.name);

  /** Anybody can cause these records, so only so many an hour are kept. The log of the server has all of them. */
  private readonly unknownRecords = new RateLimiterMemory({ points: 30, duration: 3_600 });

  constructor(
    private readonly database: PlatformDatabase,
    private readonly passwords: PasswordService,
    private readonly sessions: PlatformSessionService,
    private readonly tokens: PlatformTokens,
  ) {}

  async login(email: string, password: string): Promise<PlatformSignedInResult> {
    const refusal = delay(REFUSAL_MS, undefined, { ref: false });
    const account = await this.database.client.platformAdministrator.findUnique({
      where: { email },
      select: { id: true, credential: { select: { passwordHash: true } } },
    });
    const passwordHash = account?.credential?.passwordHash;
    // Before the lock, because it is slow on purpose. Takes as long without an account.
    const matches = await this.passwords.verify(password, passwordHash);
    if (!account || !passwordHash) {
      await this.recordUnknown({ action: "platform.auth.login", subjectId: account?.id });
      await refusal;
      throw this.invalidCredentials(account?.id);
    }
    const session = await this.database.transaction((tx) => this.enter(tx, account.id, passwordHash, matches));
    if (!session) {
      await refusal;
      throw this.invalidCredentials(account.id);
    }

    this.logger.log(`Signed in: administrator ${account.id}, session ${session.id} [${requestContext().requestId}]`);
    return this.signedIn(session);
  }

  async refresh(refreshToken: string | undefined): Promise<PlatformSignedInResult> {
    if (!refreshToken) throw this.sessions.ended();
    return this.signedIn(await this.sessions.refresh(refreshToken));
  }

  async logout(refreshToken: string | undefined): Promise<void> {
    if (!refreshToken) return;
    await this.database.transaction(async (tx) => {
      const administratorId = await this.sessions.endByToken(tx, refreshToken);
      if (administratorId) await this.record(tx, administratorId, { action: "platform.auth.logout" });
    });
  }

  async logoutAll({ id }: PlatformAdministratorContext): Promise<void> {
    await this.database.transaction(async (tx) => {
      await lockAdministrator(tx, id);
      await this.sessions.endAll(tx, id);
      await this.record(tx, id, { action: "platform.auth.logout-all" });
    });
    this.logger.log(`Signed out everywhere: administrator ${id} [${requestContext().requestId}]`);
  }

  /** Identifies the bearer of an access token. Checked on every request, so that ending a session works at once. */
  async authenticate(accessToken: string): Promise<PlatformAdministratorContext> {
    const claims = await this.tokens.verify(accessToken);
    if (!claims || !(await this.sessions.isOpen(claims.sid, claims.sub))) {
      throw new UnauthorizedException("Authentication required");
    }
    const { permissions } = await this.profile(claims.sub);
    return { id: claims.sub, sessionId: claims.sid, permissions: new Set(permissions) };
  }

  async profile(id: string): Promise<PlatformProfile> {
    const administrator = await this.database.client.platformAdministrator.findUniqueOrThrow({
      where: { id },
      select: { id: true, name: true, email: true, role: true },
    });
    return { administrator, permissions: PERMISSIONS_OF_ROLE[administrator.role] };
  }

  /** Keeps the current session and ends all others. */
  async changePassword(
    { id, sessionId }: PlatformAdministratorContext,
    currentPassword: string,
    newPassword: string,
  ): Promise<void> {
    const { passwordHash, administrator } = await this.database.client.platformCredential.findUniqueOrThrow({
      where: { administratorId: id },
      select: { passwordHash: true, administrator: { select: { email: true } } },
    });
    const incorrect = passwordError("currentPassword", "currentPassword is incorrect");
    if (!(await this.passwords.verify(currentPassword, passwordHash))) {
      await this.record(this.database.client, id, { action: "platform.password.change", outcome: "FAILURE" });
      throw incorrect;
    }
    if (newPassword === currentPassword) {
      throw passwordError("newPassword", "newPassword must differ from the current password");
    }
    const newHash = await this.accept(newPassword, administrator.email);

    await this.database.transaction(async (tx) => {
      await lockAdministrator(tx, id);
      if (!(await this.sessions.isOpen(sessionId, id, tx))) throw this.sessions.ended();
      const { count } = await tx.platformCredential.updateMany({
        where: { administratorId: id, passwordHash },
        data: { passwordHash: newHash, failedAttempts: 0, lockedUntil: null },
      });
      if (count === 0) throw incorrect; // Changed by another request in the meantime.
      await this.sessions.endAll(tx, id, { except: sessionId });
      await this.record(tx, id, { action: "platform.password.change" });
    });
    this.logger.log(`Password changed: administrator ${id} [${requestContext().requestId}]`);
  }

  /** The person with a setup link chooses the password. It opens no session: they sign in with it next. */
  async completeSetup(token: string, newPassword: string): Promise<void> {
    const tokenHash = hashToken(token);
    const setup = await this.database.client.platformSetupToken.findUnique({
      where: { tokenHash, expiresAt: { gt: new Date() } },
      select: { administratorId: true, administrator: { select: { email: true } } },
    });
    if (!setup) {
      await this.recordUnknown({ action: "platform.setup.refused" });
      throw this.invalidLink();
    }
    const { administratorId: id } = setup;
    const passwordHash = await this.accept(newPassword, setup.administrator.email);

    const isComplete = await this.database.transaction(async (tx) => {
      const status = await lockAdministrator(tx, id);
      // The link may have been used, replaced or cancelled, or may have expired, while this waited.
      const used = await tx.$executeRaw`
        DELETE FROM platform_setup_tokens
        WHERE administrator_id = ${id}::uuid AND token_hash = ${tokenHash} AND expires_at > clock_timestamp()`;
      if (status !== "PENDING" || used !== 1) {
        await this.record(tx, null, { action: "platform.setup.refused", subjectId: id, outcome: "FAILURE" });
        return false;
      }
      await tx.platformCredential.create({ data: { administratorId: id, passwordHash }, select: { createdAt: true } });
      await tx.platformAdministrator.update({ where: { id }, data: { status: "ACTIVE" }, select: { id: true } });
      await tx.platformAdministrator.updateMany({
        where: { id, setupCompletedAt: null },
        data: { setupCompletedAt: new Date() },
      });
      await this.record(tx, id, { action: "platform.setup.complete" });
      return true;
    });
    if (!isComplete) throw this.invalidLink();
    this.logger.log(`Setup completed: administrator ${id} [${requestContext().requestId}]`);
  }

  /** The rest of a sign-in, under the lock. Undefined if it is refused, which is saved. */
  private async enter(
    tx: PlatformClient,
    id: string,
    passwordHash: string,
    matches: boolean,
  ): Promise<IssuedPlatformSession | undefined> {
    const refuse = async (entry: Pick<PlatformAuditEntry, "outcome" | "after">) => {
      await this.record(tx, null, { action: "platform.auth.login", subjectId: id, ...entry });
      return undefined;
    };
    const status = await lockAdministrator(tx, id);
    const [credential] = await tx.$queryRaw<{ isUnchanged: boolean; isLocked: boolean; failedAttempts: number }[]>`
      SELECT password_hash = ${passwordHash} AS "isUnchanged", failed_attempts AS "failedAttempts",
        coalesce(locked_until > clock_timestamp(), false) AS "isLocked"
      FROM platform_credentials WHERE administrator_id = ${id}::uuid`;
    // Not counted while it is locked. Otherwise anybody could keep it locked for good.
    if (status !== "ACTIVE" || !credential?.isUnchanged || credential.isLocked) return refuse({ outcome: "DENIED" });

    if (!matches) {
      const failedAttempts = credential.failedAttempts + 1;
      const minutes = lockMinutes(failedAttempts);
      await tx.$executeRaw`
        UPDATE platform_credentials SET failed_attempts = ${failedAttempts}, updated_at = clock_timestamp(),
          locked_until = CASE WHEN ${minutes}::int > 0 THEN clock_timestamp() + make_interval(mins => ${minutes}::int) END
        WHERE administrator_id = ${id}::uuid`;
      return refuse({
        outcome: "FAILURE",
        ...(minutes > 0 && { after: { failedAttempts, lockedForMinutes: minutes } }),
      });
    }
    await tx.platformCredential.update({
      where: { administratorId: id },
      data: { failedAttempts: 0, lockedUntil: null },
      select: { administratorId: true },
    });
    await this.record(tx, id, { action: "platform.auth.login" });
    return this.sessions.open(tx, id);
  }

  private accept(newPassword: string, email: string): Promise<string> {
    this.passwords.assertAcceptable(newPassword, { email, phone: null }, PLATFORM_PASSWORD_MIN_LENGTH);
    return this.passwords.hash(newPassword);
  }

  private async signedIn(session: IssuedPlatformSession): Promise<PlatformSignedInResult> {
    const { id, administratorId, refreshToken, expiresAt } = session;
    const grant: PlatformGrant = {
      accessToken: await this.tokens.sign({ sub: administratorId, sid: id }),
      tokenType: "Bearer",
      expiresIn: ACCESS_TOKEN_LIFETIME,
      ...(await this.profile(administratorId)),
    };
    return { grant, refreshToken, expiresAt };
  }

  /** Of the administrator who acts, or of nobody. The one concerned is the same person, unless named. */
  private record(
    tx: Pick<PlatformClient, "platformAuditLog">,
    administratorId: string | null,
    entry: Omit<PlatformAuditEntry, "actor" | "requestId">,
  ): Promise<void> {
    return recordPlatformAudit(tx, {
      subjectId: administratorId ?? undefined,
      ...entry,
      actor: administratorId === null ? null : { administratorId },
      requestId: requestContext().requestId,
    });
  }

  private async recordUnknown(entry: Pick<PlatformAuditEntry, "action" | "subjectId">): Promise<void> {
    const isKept = await this.unknownRecords.consume("all").then(
      () => true,
      () => false,
    );
    if (isKept) await this.record(this.database.client, null, { ...entry, outcome: "FAILURE" });
  }

  private invalidCredentials(id: string | undefined): UnauthorizedException {
    // The same answer for every reason, also for a locked account. Without the address, which is personal data.
    this.logger.warn(`Sign-in failed: administrator ${id ?? "unknown"} [${requestContext().requestId}]`);
    return new UnauthorizedException({
      code: "INVALID_CREDENTIALS",
      message:
        "The email or password is incorrect. After five wrong attempts, sign-in is locked for up to 15 minutes at a time",
    });
  }

  private invalidLink(): BadRequestException {
    return new BadRequestException({
      code: "SETUP_TOKEN_INVALID",
      message: "This link was used already or has expired. Ask for a new one",
    });
  }
}
