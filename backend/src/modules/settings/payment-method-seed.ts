import type { PrismaClient } from "../../generated/prisma/client.ts";

const DEFAULTS = [
  { name: "Cash", kind: "CASH" },
  { name: "UPI", kind: "UPI" },
  { name: "Bank transfer", kind: "BANK_TRANSFER" },
  { name: "Cheque", kind: "CHEQUE" },
] as const;

/**
 * Gives the usual payment methods to every business that has none at all. Returns the number of these businesses.
 * What a business renamed, added or deactivated stays as it is. Run by the schema owner, like the seed of permissions.
 */
export async function seedPaymentMethods(client: PrismaClient): Promise<number> {
  const businesses = await client.business.findMany({ select: { id: true }, orderBy: { id: "asc" } });
  let seeded = 0;
  for (const { id: tenantId } of businesses) {
    seeded += await client.$transaction(async (tx) => {
      // Row-Level Security applies to the schema owner too. The filters also hold for a superuser.
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
      if ((await tx.paymentMethod.count({ where: { tenantId } })) > 0) return 0;
      await tx.paymentMethod.createMany({
        data: DEFAULTS.map((method) => ({ ...method, tenantId })),
        skipDuplicates: true,
      });
      return 1;
    });
  }
  return seeded;
}
