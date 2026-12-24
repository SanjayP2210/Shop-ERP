import { Injectable } from "@nestjs/common";
import { DatabaseService } from "../../database/database.service.ts";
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
