// Run with: npm run business:reactivate -- <business code> "<who asked for it, and why>"
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client.ts";
import { reactivateBusiness } from "../src/modules/tenants/reactivate-business.ts";

const [code, reason, ...rest] = process.argv.slice(2);
if (!code || !reason || rest.length > 0) {
  throw new Error('Usage: npm run business:reactivate -- <business code> "<who asked for it, and why>"');
}
const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("Set DATABASE_URL (see .env.example)");

// The time zone for the same reason as in DatabaseService.
const client = new PrismaClient({
  adapter: new PrismaPg({ connectionString, options: "-c TimeZone=UTC" }),
  errorFormat: "minimal",
});
try {
  const { name, changed } = await reactivateBusiness(client, code, reason);
  console.log(changed ? `${name} is active again.` : `${name} was active already. Nothing changed.`);
} finally {
  await client.$disconnect();
}
