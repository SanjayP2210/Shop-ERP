import { ConflictException, Injectable } from "@nestjs/common";
import { requireTenant, requireUser } from "../common/context/request-context.ts";
import type { Prisma } from "../generated/prisma/client.ts";
import { isLockConflict } from "./lock-conflict.ts";
import { DatabaseService } from "./database.service.ts";

/** Tables without Row-Level Security: of the `auth`, `access` and `tenants` modules, and of the platform. */
type IdentityModel =
  | "business"
  | "businessMembership"
  | "ownerInvitation"
  | "passwordResetToken"
  | "platformAdministrator"
  | "platformAuditLog"
  | "platformCredential"
  | "platformRefreshToken"
  | "platformSession"
  | "platformSetupToken"
  | "refreshToken"
  | "session"
  | "user"
  | "userCredential";

/** A transaction limited to one tenant's rows. */
export type TenantClient = Omit<Prisma.TransactionClient, IdentityModel>;

/** Taken from the authenticated request, for explicit filters and `*ById` columns. */
export interface TenantScope {
  readonly tenantId: string;
  readonly userId: string;
}

/** A document has up to 200 lines, and may wait for others that change the same stock. */
const POSTING = { timeout: 20_000, lockTimeout: 8_000 };
const POSTING_ATTEMPTS = 3;

/** The only database access for business modules. */
@Injectable()
export class TenantDatabase {
  constructor(private readonly database: DatabaseService) {}

  /**
   * Runs `work` in one transaction for the business of the current request. The caller cannot
   * choose the tenant. Without a verified one it fails, and nothing is sent to the database.
   */
  async run<T>(work: (tx: TenantClient, scope: TenantScope) => Promise<T>): Promise<T> {
    const scope = this.scope();
    return this.database.withTenant(scope.tenantId, (tx) => work(tx, scope));
  }

  /**
   * Like {@link run}, for work on documents and stock, which locks many rows. If PostgreSQL ends it because
   * of a deadlock, nothing was saved and all of it runs again, so `work` must have no other effects.
   */
  async post<T>(work: (tx: TenantClient, scope: TenantScope) => Promise<T>): Promise<T> {
    const scope = this.scope();
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.database.withTenant(scope.tenantId, (tx) => work(tx, scope), POSTING);
      } catch (error) {
        const conflict = isLockConflict(error);
        if (!conflict) throw error;
        if (conflict === "deadlock" && attempt < POSTING_ATTEMPTS) continue;
        throw new ConflictException({
          code: "CONCURRENT_CHANGE",
          message: "Someone else is changing the same records. Nothing was saved. Try again",
        });
      }
    }
  }

  private scope(): TenantScope {
    return { userId: requireUser().id, tenantId: requireTenant().id };
  }
}
