import type { PrismaClient } from "../../generated/prisma/client.ts";
import { DEFAULT_ROLES, PERMISSIONS, type RoleCode } from "./permission-catalogue.ts";

export interface AccessSeedResult {
  businesses: number;
  permissionsCreated: number;
  rolesCreated: number;
  permissionsAssigned: number;
}

/** One transaction covers every business, so it may take longer than a request. */
const TIMEOUT_MS = 5 * 60_000;

/**
 * Creates what is missing of the permission catalogue, and of the default roles in every business.
 * It never changes or removes anything, and repeating it does nothing.
 *
 * A business may take a default permission away from its admins or staff. So an existing role gets
 * only permissions that are new in this run, unless it has none at all. The owner gets them all.
 *
 * Needs the schema owner: the application's own role cannot write to `permissions`.
 */
export async function seedAccess(client: PrismaClient): Promise<AccessSeedResult> {
  return client.$transaction(
    async (tx) => {
      // A second run waits here, and then finds everything in place. Reading stays possible.
      await tx.$executeRaw`LOCK TABLE permissions IN SHARE ROW EXCLUSIVE MODE`;

      const known = new Set((await tx.permission.findMany({ select: { code: true } })).map(({ code }) => code));
      const missing = Object.entries(PERMISSIONS).filter(([code]) => !known.has(code));
      await tx.permission.createMany({ data: missing.map(([code, description]) => ({ code, description })) });
      const permissions = await tx.permission.findMany({ select: { id: true, code: true } });

      const businesses = await tx.business.findMany({ select: { id: true }, orderBy: { id: "asc" } });
      const result: AccessSeedResult = {
        businesses: businesses.length,
        permissionsCreated: missing.length,
        rolesCreated: 0,
        permissionsAssigned: 0,
      };
      for (const { id: tenantId } of businesses) {
        // Row-Level Security applies to the schema owner too. The filters also hold for a superuser.
        await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
        const created = await tx.role.createMany({
          data: Object.entries(DEFAULT_ROLES).map(([code, { name }]) => ({ tenantId, code, name })),
          skipDuplicates: true,
        });
        result.rolesCreated += created.count;

        const roles = await tx.role.findMany({
          where: { tenantId, code: { in: Object.keys(DEFAULT_ROLES) } },
          select: { id: true, code: true, _count: { select: { rolePermissions: true } } },
        });
        for (const role of roles) {
          const defaults = new Set<string>(DEFAULT_ROLES[role.code as RoleCode].permissions);
          const complete = role.code === "BUSINESS_OWNER" || role._count.rolePermissions === 0;
          const assigned = await tx.rolePermission.createMany({
            data: permissions
              .filter(({ code }) => defaults.has(code) && (complete || !known.has(code)))
              .map(({ id: permissionId }) => ({ tenantId, roleId: role.id, permissionId })),
            skipDuplicates: true,
          });
          result.permissionsAssigned += assigned.count;
        }
      }
      return result;
    },
    { timeout: TIMEOUT_MS },
  );
}
