import type { PrismaClient } from "../../generated/prisma/client.ts";

export interface Reactivation {
  name: string;
  /** False if the business was active already. Then nothing is written. */
  changed: boolean;
}

/**
 * Undoes the deactivation of a business, never a suspension by the platform. For an operator with access to the server, through `npm run
 * business:reactivate`: nobody can work in an inactive business, so no request may do this.
 *
 * Works with the restricted role of the application, and Row-Level Security applies.
 *
 * @param reason Who asked for it and why. Kept in the audit log, because no user of the application acts.
 */
export async function reactivateBusiness(client: PrismaClient, code: string, reason: string): Promise<Reactivation> {
  if (!/^[^\p{Cc}\p{Cs}]{1,500}$/u.test(reason) || !reason.trim()) {
    throw new Error("Give a reason of at most 500 characters: who asked for the reactivation, and why");
  }
  return client.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM businesses WHERE code = ${code} FOR NO KEY UPDATE`;
    const business = await tx.business.findUnique({
      where: { code },
      select: { id: true, name: true, status: true },
    });
    if (!business) throw new Error(`No business has the code "${code}"`);
    const { id, name, status } = business;
    if (status === "ACTIVE") return { name, changed: false };
    if (status !== "INACTIVE") throw new Error(`${name} is suspended by the platform. Only the platform can lift that`);

    await tx.$executeRaw`SELECT set_config('app.tenant_id', ${id}, true)`;
    await tx.business.update({ where: { id }, data: { status: "ACTIVE" }, select: { id: true } });
    await tx.auditLog.create({
      data: {
        tenantId: id,
        action: "business.reactivate",
        entityType: "business",
        entityId: id,
        before: { status },
        after: { status: "ACTIVE", reason: reason.trim() },
      },
      select: { id: true },
    });
    return { name, changed: true };
  });
}
