import { Injectable } from "@nestjs/common";
import { requireTenant, requireUser } from "../common/context/request-context.ts";
import type { Prisma } from "../generated/prisma/client.ts";
import { DatabaseService } from "./database.service.ts";

/** Tables without Row-Level Security that belong to the `auth`, `access` and `tenants` modules. */
type IdentityModel =
  "business" | "businessMembership" | "passwordResetToken" | "refreshToken" | "session" | "user" | "userCredential";

/** A transaction limited to one tenant's rows. */
export type TenantClient = Omit<Prisma.TransactionClient, IdentityModel>;

/** Taken from the authenticated request, for explicit filters and `*ById` columns. */
export interface TenantScope {
  readonly tenantId: string;
  readonly userId: string;
}

/** The only database access for business modules. */
@Injectable()
export class TenantDatabase {
  constructor(private readonly database: DatabaseService) {}

  /**
   * Runs `work` in one transaction for the business of the current request. The caller cannot
   * choose the tenant. Without a verified one it fails, and nothing is sent to the database.
   */
  async run<T>(work: (tx: TenantClient, scope: TenantScope) => Promise<T>): Promise<T> {
    const scope: TenantScope = { userId: requireUser().id, tenantId: requireTenant().id };
    return this.database.withTenant(scope.tenantId, (tx) => work(tx, scope));
  }
}
