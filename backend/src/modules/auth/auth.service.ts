import { ForbiddenException, Injectable, Logger, UnauthorizedException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { type RequestContext, requestContext } from "../../common/context/request-context.ts";
import type { AuthenticatedUser } from "../../common/context/request-context.ts";
import { Environment } from "../../config/environment.ts";
import { DatabaseService } from "../../database/database.service.ts";
import { AccessService, type Membership, type UserProfile } from "../access/index.ts";
import { userByIdentifier } from "./identifier.ts";
import { PasswordService, passwordError } from "./password.service.ts";
import { type OpenSession, SessionService } from "./session.service.ts";

/** Claims of an access token. They identify; permissions are read from the database. */
interface AccessClaims {
  sub: string;
  sid: string;
  /** The selected business. Its membership is verified again on every request. */
  tid?: string;
}

export interface Profile {
  user: UserProfile;
  memberships: Membership[];
  activeBusinessId: string | null;
}

export interface AccessGrant extends Profile {
  accessToken: string;
  tokenType: "Bearer";
  /** Seconds. */
  expiresIn: number;
}

/** The refresh token goes into a cookie, never into the response body. */
export interface SignedIn {
  grant: AccessGrant;
  refreshToken: string;
  expiresAt: Date;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly environment: Environment,
    private readonly jwt: JwtService,
    private readonly access: AccessService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
  ) {}

  async login(identifier: string, password: string): Promise<SignedIn> {
    const credential = await this.database.unscoped.userCredential.findFirst({
      where: { user: userByIdentifier(identifier) },
      select: { userId: true, passwordHash: true, user: { select: { status: true } } },
    });
    const matches = await this.passwords.verify(password, credential?.passwordHash);
    if (!credential || !matches || credential.user.status !== "ACTIVE") {
      throw this.invalidCredentials(credential?.userId);
    }

    const { userId, passwordHash } = credential;
    const memberships = await this.access.listActiveMemberships(userId);
    const issued = await this.database.unscoped.$transaction(async (tx) => {
      // A password change that finished since the check above must also end this sign-in. The lock
      // makes one that is still running wait, so that it revokes the new session.
      const unchanged = await tx.$queryRaw<unknown[]>`
        SELECT 1 FROM user_credentials
        WHERE user_id = ${userId}::uuid AND password_hash = ${passwordHash} FOR SHARE`;
      if (unchanged.length === 0) return undefined;
      const only = memberships.length === 1 ? memberships[0] : undefined;
      return this.sessions.open(tx, userId, only?.businessId ?? null);
    });
    if (!issued) throw this.invalidCredentials(userId);

    this.logger.log(`Signed in: user ${userId}, session ${issued.session.id} [${requestContext().requestId}]`);
    return this.signedIn(issued.session, issued.refreshToken, memberships);
  }

  async refresh(refreshToken: string | undefined): Promise<SignedIn> {
    if (!refreshToken) {
      throw new UnauthorizedException({ code: "SESSION_ENDED", message: "Your session has ended. Sign in again" });
    }
    const issued = await this.sessions.refresh(refreshToken);
    return this.signedIn(
      issued.session,
      issued.refreshToken,
      await this.access.listActiveMemberships(issued.session.userId),
    );
  }

  async logout(refreshToken: string | undefined): Promise<void> {
    if (refreshToken) await this.sessions.revokeByToken(refreshToken);
  }

  async logoutAll({ id }: AuthenticatedUser): Promise<void> {
    await this.sessions.revokeAll(id);
    this.logger.log(`Signed out everywhere: user ${id} [${requestContext().requestId}]`);
  }

  /** Identifies the bearer of an access token, and the business it may work in. */
  async authenticate(accessToken: string): Promise<Pick<RequestContext, "user" | "tenant">> {
    const claims = await this.jwt.verifyAsync<AccessClaims>(accessToken).catch(() => undefined);
    // Checked on every request, so that signing out or disabling a user takes effect at once.
    if (!claims || !(await this.sessions.isOpen(claims.sid, claims.sub))) {
      throw new UnauthorizedException("Authentication required");
    }
    const membership = claims.tid ? await this.access.findActiveMembership(claims.sub, claims.tid) : undefined;
    return {
      user: { id: claims.sub, sessionId: claims.sid },
      tenant: membership && {
        id: membership.businessId,
        role: membership.role.code,
        permissions: new Set(membership.permissions),
      },
    };
  }

  async profile(userId: string, tenantId: string | null): Promise<Profile> {
    return this.describe(userId, tenantId, await this.access.listActiveMemberships(userId));
  }

  async selectBusiness({ id, sessionId }: AuthenticatedUser, businessId: string): Promise<AccessGrant> {
    if (!(await this.access.findActiveMembership(id, businessId))) {
      // The same answer whether or not the business exists.
      throw new ForbiddenException({
        code: "BUSINESS_ACCESS_DENIED",
        message: "You do not have access to this business",
      });
    }
    const session = await this.sessions.selectTenant(sessionId, businessId);
    this.logger.log(`Selected business ${businessId}: user ${id} [${requestContext().requestId}]`);
    return this.grant(session, await this.access.listActiveMemberships(id));
  }

  /** Keeps the current session and ends all others. */
  async changePassword(user: AuthenticatedUser, currentPassword: string, newPassword: string): Promise<void> {
    const credential = await this.database.unscoped.userCredential.findUniqueOrThrow({
      where: { userId: user.id },
      select: { passwordHash: true, user: { select: { email: true, phone: true } } },
    });
    const incorrect = passwordError("currentPassword", "currentPassword is incorrect");
    if (!(await this.passwords.verify(currentPassword, credential.passwordHash))) throw incorrect;
    if (newPassword === currentPassword) {
      throw passwordError("newPassword", "newPassword must differ from the current password");
    }
    this.passwords.assertAcceptable(newPassword, credential.user);

    const passwordHash = await this.passwords.hash(newPassword);
    await this.database.unscoped.$transaction(async (tx) => {
      const { count } = await tx.userCredential.updateMany({
        where: { userId: user.id, passwordHash: credential.passwordHash },
        data: { passwordHash },
      });
      if (count === 0) throw incorrect; // Changed by another request in the meantime.
      await tx.passwordResetToken.deleteMany({ where: { userId: user.id } });
      await this.sessions.revokeAll(user.id, { tx, except: user.sessionId });
    });
    this.logger.log(`Password changed: user ${user.id} [${requestContext().requestId}]`);
  }

  private async signedIn(session: OpenSession, refreshToken: string, memberships: Membership[]): Promise<SignedIn> {
    return { grant: await this.grant(session, memberships), refreshToken, expiresAt: session.expiresAt };
  }

  private async grant(session: OpenSession, memberships: Membership[]): Promise<AccessGrant> {
    const profile = await this.describe(session.userId, session.tenantId, memberships);
    const claims: Omit<AccessClaims, "sub"> = { sid: session.id, tid: profile.activeBusinessId ?? undefined };
    return {
      accessToken: await this.jwt.signAsync(claims, { subject: session.userId }),
      tokenType: "Bearer",
      expiresIn: this.environment.JWT_ACCESS_EXPIRES_IN,
      ...profile,
    };
  }

  /** The selected business counts only while the user still has access to it. */
  private async describe(userId: string, tenantId: string | null, memberships: Membership[]): Promise<Profile> {
    const active = memberships.find(({ businessId }) => businessId === tenantId);
    return { user: await this.access.getUser(userId), memberships, activeBusinessId: active?.businessId ?? null };
  }

  private invalidCredentials(userId: string | undefined): UnauthorizedException {
    // Without the identifier, which is personal data, or a password typed into the wrong field.
    this.logger.warn(`Sign-in failed: user ${userId ?? "unknown"} [${requestContext().requestId}]`);
    return new UnauthorizedException({
      code: "INVALID_CREDENTIALS",
      message: "The email, mobile number or password is incorrect",
    });
  }
}
