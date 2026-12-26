import type { PrismaClient } from "../../generated/prisma/client.ts";

/**
 * Gives a cash and a bank account to every business that has no account at all, and makes them the default of its
 * payment methods. A method of the kind OTHER gets none, because it may use either. Returns the number of these
 * businesses. Run after the payment methods, by the schema owner. What a business has already stays as it is.
 */
export async function seedFinancialAccounts(client: PrismaClient): Promise<number> {
  const businesses = await client.business.findMany({ select: { id: true }, orderBy: { id: "asc" } });
  let seeded = 0;
  for (const { id: tenantId } of businesses) {
    seeded += await client.$transaction(async (tx) => {
      // Row-Level Security applies to the schema owner too. The filters also hold for a superuser.
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
      if ((await tx.financialAccount.count({ where: { tenantId } })) > 0) return 0;
      const cash = await tx.financialAccount.create({ data: { tenantId, name: "Cash", kind: "CASH" } });
      const bank = await tx.financialAccount.create({ data: { tenantId, name: "Bank account", kind: "BANK" } });
      const methods = await tx.paymentMethod.findMany({ where: { tenantId, kind: { not: "OTHER" } } });
      await tx.paymentMethodAccount.createMany({
        data: methods.map(({ id, kind }) => ({
          tenantId,
          paymentMethodId: id,
          financialAccountId: kind === "CASH" ? cash.id : bank.id,
        })),
        skipDuplicates: true,
      });
      return 1;
    });
  }
  return seeded;
}
