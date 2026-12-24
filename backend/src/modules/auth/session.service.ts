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
  expiresAt: Date;
}

export interface IssuedSession {
  session: OpenSession;
  refreshToken: string;
}

const SESSION_STATE = {
  id: true,
  userId: true,
  tenantId: true,
  expiresAt: true,
  revokedAt: true,
  user: { select: { status: true } },
} satisfies Prisma.SessionSelect;

type SessionState = Prisma.SessionGetPayload<{ select: typeof SESSION_STATE }>;

const isOpen = ({ expiresAt, revokedAt, user }: SessionState): boolean =>
  revokedAt === null && expiresAt > new Date() && user.status === "ACTIVE";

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
    const now = Date.now();
    const expired = { userId, expiresAt: { lt: new Date(now - EXPIRED_SESSION_RETENTION_MS) } };
    await tx.refreshToken.deleteMany({ where: { session: expired } });
    await tx.session.deleteMany({ where: expired });

    const refreshToken = createToken();
    const session = await tx.session.create({
      data: { userId, tenantId, expiresAt: new Date(now + this.environment.JWT_REFRESH_EXPIRES_IN * 1_000) },
      select: { id: true, userId: true, tenantId: true, expiresAt: true },
    });
    await tx.refreshToken.create({ data: { sessionId: session.id, tokenHash: hashToken(refreshToken) } });
    return { session, refreshToken };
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
   * Exchanges a refresh token for the next one. A token works once: of several simultaneous
   * requests one succeeds. Using it again later means that it was copied, and ends the session.
   */
  async refresh(token: string): Promise<IssuedSession> {
    const presented = await this.database.unscoped.refreshToken.findUnique({
      where: { tokenHash: hashToken(token) },
      select: { id: true, usedAt: true, session: { select: SESSION_STATE } },
    });
    if (!presented || !isOpen(presented.session)) throw this.ended();
    const { session } = presented;

    const now = new Date();
    const refreshToken = createToken();
    const exchanged = await this.database.unscoped.$transaction(async (tx) => {
      // Simultaneous requests wait here for the first one, and then no longer match.
      const { count } = await tx.refreshToken.updateMany({
        where: { id: presented.id, usedAt: null },
        data: { usedAt: now },
      });
      if (count === 0) return false;
      await tx.refreshToken.create({ data: { sessionId: session.id, tokenHash: hashToken(refreshToken) } });
      return true;
    });
    if (exchanged) return { session, refreshToken };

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
      select: { id: true, userId: true, tenantId: true, expiresAt: true },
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
