import { ConflictException, Injectable, Logger, UnauthorizedException } from "@nestjs/common";
import { Environment } from "../../config/environment.ts";
import { DatabaseService } from "../../database/database.service.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import { createToken, hashToken } from "./tokens.ts";

/** A token used again this soon after its exchange is taken for a second browser tab, not theft. */
const CONCURRENT_REFRESH_MS = 10_000;

/** Expired sessions are kept a little longer, so that deleting them cannot meet a refresh in progress. */
const EXPIRED_SESSION_RETENTION_MS = 24 * 3_600_000;

export interface OpenSession {
  id: string;
  userId: string;
  tenantId: string | null;
}

export interface IssuedSession {
  session: OpenSession;
  refreshToken: string;
  /** When the refresh token stops working if it is not used. */
  expiresAt: Date;
}

const OPEN_SESSION = { id: true, userId: true, tenantId: true } satisfies Prisma.SessionSelect;

const SESSION_STATE = {
  ...OPEN_SESSION,
  expiresAt: true,
  idleExpiresAt: true,
  revokedAt: true,
  user: { select: { status: true } },
} satisfies Prisma.SessionSelect;

type SessionState = Prisma.SessionGetPayload<{ select: typeof SESSION_STATE }>;

const earlier = (a: Date, b: Date): Date => (a < b ? a : b);

const isOpen = ({ expiresAt, idleExpiresAt, revokedAt, user }: SessionState): boolean =>
  revokedAt === null && earlier(expiresAt, idleExpiresAt) > new Date() && user.status === "ACTIVE";

/** Sessions and their refresh tokens. Only token hashes reach the database. */
@Injectable()
export class SessionService {
  private readonly logger = new Logger(SessionService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly environment: Environment,
  ) {}

  /** Opens a session in the caller's transaction, and deletes the user's long expired ones. */
  async open(tx: Prisma.TransactionClient, userId: string, tenantId: string | null): Promise<IssuedSession> {
    const now = new Date();
    const lapsed = { lt: new Date(now.getTime() - EXPIRED_SESSION_RETENTION_MS) };
    const expired = { userId, OR: [{ expiresAt: lapsed }, { idleExpiresAt: lapsed }] };
    await tx.refreshToken.deleteMany({ where: { session: expired } });
    await tx.session.deleteMany({ where: expired });

    const refreshToken = createToken();
    const expiresAt = new Date(now.getTime() + this.environment.SESSION_ABSOLUTE_EXPIRES_IN * 1_000);
    const idleExpiresAt = this.idleExpiry(now);
    const session = await tx.session.create({
      data: { userId, tenantId, expiresAt, idleExpiresAt },
      select: OPEN_SESSION,
    });
    await tx.refreshToken.create({ data: { sessionId: session.id, tokenHash: hashToken(refreshToken) } });
    return { session, refreshToken, expiresAt: earlier(expiresAt, idleExpiresAt) };
  }

  /** Whether an access token of this session may still be used. */
  async isOpen(sessionId: string, userId: string): Promise<boolean> {
    const session = await this.database.unscoped.session.findUnique({
      where: { id: sessionId, userId },
      select: SESSION_STATE,
    });
    return session !== null && isOpen(session);
  }

  /**
   * Exchanges a refresh token for the next one, which counts as using the session. A token works
   * once: of several simultaneous requests one succeeds. Using it again later means that it was
   * copied, and ends the session.
   */
  async refresh(token: string): Promise<IssuedSession> {
    const presented = await this.database.unscoped.refreshToken.findUnique({
      where: { tokenHash: hashToken(token) },
      select: { id: true, usedAt: true, session: { select: SESSION_STATE } },
    });
    if (!presented || !isOpen(presented.session)) throw this.ended();
    const { session } = presented;

    const now = new Date();
    const idleExpiresAt = this.idleExpiry(now);
    const refreshToken = createToken();
    const exchanged = await this.database.unscoped.$transaction(async (tx) => {
      // Simultaneous requests wait here for the first one, and then no longer match.
      const { count } = await tx.refreshToken.updateMany({
        where: { id: presented.id, usedAt: null },
        data: { usedAt: now },
      });
      if (count === 0) return false;
      // Signing out or changing the password may have ended the session since it was read above.
      const used = await tx.session.updateMany({
        where: { id: session.id, revokedAt: null },
        data: { idleExpiresAt },
      });
      if (used.count === 0) throw this.ended();
      await tx.refreshToken.create({ data: { sessionId: session.id, tokenHash: hashToken(refreshToken) } });
      return true;
    });
    if (exchanged) return { session, refreshToken, expiresAt: earlier(session.expiresAt, idleExpiresAt) };

    const age = now.getTime() - (presented.usedAt ?? now).getTime();
    if (age < CONCURRENT_REFRESH_MS) {
      throw new ConflictException({
        code: "REFRESH_CONFLICT",
        message: "The session was refreshed by another request. Try again",
      });
    }
    await this.revoke({ id: session.id });
    this.logger.warn(`Refresh token reused: session ${session.id} of user ${session.userId} revoked`);
    throw this.ended();
  }

  async selectTenant(sessionId: string, tenantId: string): Promise<OpenSession> {
    return this.database.unscoped.session.update({
      where: { id: sessionId },
      data: { tenantId },
      select: OPEN_SESSION,
    });
  }

  /** Ends the session a refresh token belongs to. Unknown tokens are ignored. */
  async revokeByToken(token: string): Promise<void> {
    await this.revoke({ refreshTokens: { some: { tokenHash: hashToken(token) } } });
  }

  async revokeAll(
    userId: string,
    { tx, except }: { tx?: Prisma.TransactionClient; except?: string } = {},
  ): Promise<void> {
    await this.revoke({ userId, ...(except && { id: { not: except } }) }, tx);
  }

  private idleExpiry(now: Date): Date {
    return new Date(now.getTime() + this.environment.JWT_REFRESH_EXPIRES_IN * 1_000);
  }

  private async revoke(
    where: Prisma.SessionWhereInput,
    client: Prisma.TransactionClient = this.database.unscoped,
  ): Promise<void> {
    await client.session.updateMany({ where: { ...where, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  private ended(): UnauthorizedException {
    return new UnauthorizedException({ code: "SESSION_ENDED", message: "Your session has ended. Sign in again" });
  }
}
