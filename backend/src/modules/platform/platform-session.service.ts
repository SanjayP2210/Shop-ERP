import { ConflictException, Injectable, Logger, UnauthorizedException } from "@nestjs/common";
import { requestContext } from "../../common/context/request-context.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import { createToken, hashToken } from "../auth/tokens.ts";
import { recordPlatformAudit } from "./platform-audit.ts";
import { type PlatformClient, PlatformDatabase } from "./platform-database.ts";

/** Without use. A tab that is open uses the session only when something is done in it. */
export const IDLE_LIFETIME_MS = 30 * 60_000;
/** However much it is used, counted from sign-in: one working day. */
export const ABSOLUTE_LIFETIME_MS = 8 * 3_600_000;

/** A token used again this soon after its exchange is taken for a second browser tab, not theft. */
const CONCURRENT_REFRESH_MS = 10_000;
/** Expired sessions are kept a little longer, so that deleting them cannot meet a refresh in progress. */
const RETENTION_MS = 24 * 3_600_000;

export interface IssuedPlatformSession {
  id: string;
  administratorId: string;
  refreshToken: string;
  /** When the refresh token stops working if it is not used. */
  expiresAt: Date;
}

const STATE = {
  id: true,
  administratorId: true,
  expiresAt: true,
  idleExpiresAt: true,
  revokedAt: true,
  administrator: { select: { status: true } },
} satisfies Prisma.PlatformSessionSelect;

type SessionState = Prisma.PlatformSessionGetPayload<{ select: typeof STATE }>;

const earlier = (a: Date, b: Date): Date => (a < b ? a : b);

const isOpen = ({ expiresAt, idleExpiresAt, revokedAt, administrator }: SessionState): boolean =>
  revokedAt === null && earlier(expiresAt, idleExpiresAt) > new Date() && administrator.status === "ACTIVE";

/**
 * Sessions of administrators, which work like those of business users (SessionService) and are never mixed with them:
 * other tables, another connection and shorter lives.
 */
@Injectable()
export class PlatformSessionService {
  private readonly logger = new Logger(PlatformSessionService.name);

  constructor(private readonly database: PlatformDatabase) {}

  /**
   * Opens a session, and deletes the long expired ones of the administrator.
   *
   * @param tx A transaction that has locked the administrator and checked the password under the lock.
   */
  async open(tx: PlatformClient, administratorId: string): Promise<IssuedPlatformSession> {
    const now = Date.now();
    const lapsed = { lt: new Date(now - RETENTION_MS) };
    const expired = { administratorId, OR: [{ expiresAt: lapsed }, { idleExpiresAt: lapsed }] };
    await tx.platformRefreshToken.deleteMany({ where: { session: expired } });
    await tx.platformSession.deleteMany({ where: expired });

    const refreshToken = createToken();
    const expiresAt = new Date(now + ABSOLUTE_LIFETIME_MS);
    const idleExpiresAt = new Date(now + IDLE_LIFETIME_MS);
    const { id } = await tx.platformSession.create({
      data: { administratorId, expiresAt, idleExpiresAt },
      select: { id: true },
    });
    await tx.platformRefreshToken.create({
      data: { sessionId: id, tokenHash: hashToken(refreshToken) },
      select: { id: true },
    });
    return { id, administratorId, refreshToken, expiresAt: earlier(expiresAt, idleExpiresAt) };
  }

  /** Whether an access token of this session may still be used. */
  async isOpen(id: string, administratorId: string, client: PlatformClient = this.database.client): Promise<boolean> {
    const session = await client.platformSession.findUnique({ where: { id, administratorId }, select: STATE });
    return session !== null && isOpen(session);
  }

  /** Exchanges a refresh token for the next one. A token works once, and using it again later ends the session. */
  async refresh(token: string): Promise<IssuedPlatformSession> {
    const presented = await this.database.client.platformRefreshToken.findUnique({
      where: { tokenHash: hashToken(token) },
      select: { id: true, usedAt: true, session: { select: STATE } },
    });
    if (!presented || !isOpen(presented.session)) throw this.ended();
    const { id, administratorId, expiresAt } = presented.session;

    const now = new Date();
    const idleExpiresAt = new Date(now.getTime() + IDLE_LIFETIME_MS);
    const refreshToken = createToken();
    const isExchanged = await this.database.transaction(async (tx) => {
      // Simultaneous requests wait here for the first one, and then no longer match.
      const { count } = await tx.platformRefreshToken.updateMany({
        where: { id: presented.id, usedAt: null },
        data: { usedAt: now },
      });
      if (count === 0) return false;
      // The session may have been ended since it was read above.
      const used = await tx.platformSession.updateMany({ where: { id, revokedAt: null }, data: { idleExpiresAt } });
      if (used.count === 0) throw this.ended();
      await tx.platformRefreshToken.create({
        data: { sessionId: id, tokenHash: hashToken(refreshToken) },
        select: { id: true },
      });
      return true;
    });
    if (isExchanged) return { id, administratorId, refreshToken, expiresAt: earlier(expiresAt, idleExpiresAt) };

    const age = now.getTime() - (presented.usedAt ?? now).getTime();
    if (age < CONCURRENT_REFRESH_MS) {
      throw new ConflictException({
        code: "REFRESH_CONFLICT",
        message: "The session was refreshed by another request. Try again",
      });
    }
    await this.database.transaction(async (tx) => {
      if ((await this.revoke(tx, { id })) === 0) return;
      await recordPlatformAudit(tx, {
        actor: null,
        action: "platform.auth.token-reuse",
        outcome: "DENIED",
        subjectId: administratorId,
        requestId: requestContext().requestId,
      });
    });
    this.logger.warn(`Refresh token reused: session ${id} of administrator ${administratorId} revoked`);
    throw this.ended();
  }

  /** Ends the session a refresh token belongs to, and returns whose it was. Undefined if there was nothing to end. */
  async endByToken(tx: PlatformClient, token: string): Promise<string | undefined> {
    const found = await tx.platformRefreshToken.findUnique({
      where: { tokenHash: hashToken(token) },
      select: { session: { select: { id: true, administratorId: true } } },
    });
    if (!found || (await this.revoke(tx, { id: found.session.id })) === 0) return undefined;
    return found.session.administratorId;
  }

  /** @param tx A transaction that has locked the administrator, so that no sign-in is overlooked. */
  async endAll(tx: PlatformClient, administratorId: string, { except }: { except?: string } = {}): Promise<void> {
    await this.revoke(tx, { administratorId, ...(except && { id: { not: except } }) });
  }

  ended(): UnauthorizedException {
    return new UnauthorizedException({ code: "SESSION_ENDED", message: "Your session has ended. Sign in again" });
  }

  private async revoke(tx: PlatformClient, where: Prisma.PlatformSessionWhereInput): Promise<number> {
    const { count } = await tx.platformSession.updateMany({
      where: { ...where, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return count;
  }
}
