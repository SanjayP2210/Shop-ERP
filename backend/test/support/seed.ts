import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../src/generated/prisma/client.ts";
import { type AccessSeedResult, seedAccess } from "../../src/modules/access/access-seed.ts";
import { seedFinancialAccounts } from "../../src/modules/cash-bank/financial-account-seed.ts";
import { seedExpenseCategories } from "../../src/modules/expenses/expense-category-seed.ts";
import { seedPaymentMethods } from "../../src/modules/settings/payment-method-seed.ts";

/** Runs the seed the way prisma/seed.ts does. */
export async function runSeed(connectionString: string): Promise<AccessSeedResult> {
  const client = new PrismaClient({ adapter: new PrismaPg({ connectionString, options: "-c TimeZone=UTC" }) });
  try {
    const result = await seedAccess(client);
    await seedPaymentMethods(client);
    await seedFinancialAccounts(client);
    await seedExpenseCategories(client);
    return result;
  } finally {
    await client.$disconnect();
  }
}
