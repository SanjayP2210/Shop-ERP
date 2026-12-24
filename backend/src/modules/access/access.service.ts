import { ForbiddenException, Injectable } from "@nestjs/common";
import { requireTenant, requireUser } from "../../common/context/request-context.ts";
import { DatabaseService } from "../../database/database.service.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import type { RecordStatus } from "../../generated/prisma/enums.ts";
import { effectivePermissions } from "./permission-catalogue.ts";

export interface UserProfile {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  status: RecordStatus;
}

/** What a user may do in one business. */
export interface Membership {
  businessId: string;
  businessName: string;
  status: RecordStatus;
  role: { code: string; name: string };
  permissions: string[];
}

@Injectable()
export class AccessService {
  constructor(private readonly database: DatabaseService) {}

  async getUser(userId: string): Promise<UserProfile> {
    return this.database.unscoped.user.findUniqueOrThrow({
      where: { id: userId },
      select: { id: true, name: true, email: true, phone: true, status: true },
    });
  }

  /** The businesses a user can work in: the membership, the business and the role are all active. */
  async listActiveMemberships(userId: string): Promise<Membership[]> {
    return this.loadActive({ userId });
  }

  /** Undefined if the user may not work in this business, for whatever reason. */
  async findActiveMembership(userId: string, businessId: string): Promise<Membership | undefined> {
    const [membership] = await this.loadActive({ userId, tenantId: businessId });
    return membership;
  }

  /**
   * Runs `work` in one transaction of the selected business, one at a time in each business. The
   * request may have waited for another one that took its rights away or deactivated the business,
   * so what the guards found is verified again first.
   */
  async changeBusiness<T>(work: (tx: Prisma.TransactionClient, tenantId: string) => Promise<T>): Promise<T> {
    const { id: tenantId, role } = requireTenant();
    const userId = requireUser().id;
    return this.database.withTenant(tenantId, async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM businesses WHERE id = ${tenantId}::uuid FOR NO KEY UPDATE`;
      const membership = await tx.businessMembership.findFirst({
        where: {
          tenantId,
          userId,
          status: "ACTIVE",
          tenant: { status: "ACTIVE" },
          user: { status: "ACTIVE" },
          role: { code: role, status: "ACTIVE" },
        },
        select: { id: true },
      });
      if (!membership) throw new ForbiddenException("You do not have permission to do this");
      return work(tx, tenantId);
    });
  }

  private async loadActive(filter: { userId: string; tenantId?: string }): Promise<Membership[]> {
    const memberships = await this.database.unscoped.businessMembership.findMany({
      where: { ...filter, status: "ACTIVE", tenant: { status: "ACTIVE" } },
      select: { tenantId: true, roleId: true, status: true, tenant: { select: { name: true } } },
      orderBy: { tenant: { name: "asc" } },
    });

    // Roles are protected by Row-Level Security, so each is read inside its own business. One at a
    // time, because a user of many businesses must not take many connections at once.
    const active: Membership[] = [];
    for (const { tenantId, roleId, status, tenant } of memberships) {
      const role = await this.database.withTenant(tenantId, (tx) =>
        tx.role.findFirst({
          where: { tenantId, id: roleId, status: "ACTIVE" },
          select: {
            code: true,
            name: true,
            rolePermissions: { where: { tenantId }, select: { permission: { select: { code: true } } } },
          },
        }),
      );
      if (!role) continue;
      active.push({
        businessId: tenantId,
        businessName: tenant.name,
        status,
        role: { code: role.code, name: role.name },
        permissions: effectivePermissions(
          role.code,
          role.rolePermissions.map(({ permission }) => permission.code),
        ).sort(),
      });
    }
    return active;
  }
}
