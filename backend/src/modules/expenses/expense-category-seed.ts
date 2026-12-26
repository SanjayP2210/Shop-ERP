import type { PrismaClient } from "../../generated/prisma/client.ts";

/** Approved as the starting list on 2026-12-26 (CB-12). */
const DEFAULTS = [
  "Rent",
  "Electricity",
  "Telephone and internet",
  "Salaries and wages",
  "Transport and freight",
  "Repairs and maintenance",
  "Packing and stationery",
  "Bank charges",
  "Miscellaneous",
];

/**
 * Gives the starting list to every business that has no expense category at all. Returns the number of these
 * businesses. What a business renamed, added or deactivated stays as it is. Run by the schema owner.
 */
export async function seedExpenseCategories(client: PrismaClient): Promise<number> {
  const businesses = await client.business.findMany({ select: { id: true }, orderBy: { id: "asc" } });
  let seeded = 0;
  for (const { id: tenantId } of businesses) {
    seeded += await client.$transaction(async (tx) => {
      // Row-Level Security applies to the schema owner too. The filters also hold for a superuser.
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
      if ((await tx.expenseCategory.count({ where: { tenantId } })) > 0) return 0;
      await tx.expenseCategory.createMany({
        data: DEFAULTS.map((name) => ({ name, tenantId })),
        skipDuplicates: true,
      });
      return 1;
    });
  }
  return seeded;
}
