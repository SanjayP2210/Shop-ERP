// Run with "npm run db:seed", after the migrations and after creating a business. Safe to repeat.
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client.ts";
import { seedAccess } from "../src/modules/access/access-seed.ts";
import { seedFinancialAccounts } from "../src/modules/cash-bank/financial-account-seed.ts";
import { seedExpenseCategories } from "../src/modules/expenses/expense-category-seed.ts";
import { seedPaymentMethods } from "../src/modules/settings/payment-method-seed.ts";

const connectionString = process.env.MIGRATION_DATABASE_URL;
if (!connectionString) throw new Error("Set MIGRATION_DATABASE_URL (see .env.example)");

// The time zone for the same reason as in DatabaseService.
const client = new PrismaClient({
  adapter: new PrismaPg({ connectionString, options: "-c TimeZone=UTC" }),
  errorFormat: "minimal",
});
try {
  const { businesses, permissionsCreated, rolesCreated, permissionsAssigned } = await seedAccess(client);
  console.log(
    `Permissions created: ${permissionsCreated}. ` +
      `In ${businesses} business(es): roles created: ${rolesCreated}, permissions assigned: ${permissionsAssigned}.`,
  );
  console.log(`Payment methods created in ${await seedPaymentMethods(client)} business(es).`);
  console.log(`Cash and bank accounts created in ${await seedFinancialAccounts(client)} business(es).`);
  console.log(`Expense categories created in ${await seedExpenseCategories(client)} business(es).`);
} finally {
  await client.$disconnect();
}
