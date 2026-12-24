import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../src/generated/prisma/client.ts";
import { type AccessSeedResult, seedAccess } from "../../src/modules/access/access-seed.ts";

/** Runs the seed the way prisma/seed.ts does. */
export async function runSeed(connectionString: string): Promise<AccessSeedResult> {
  const client = new PrismaClient({ adapter: new PrismaPg({ connectionString, options: "-c TimeZone=UTC" }) });
  try {
    return await seedAccess(client);
  } finally {
    await client.$disconnect();
  }
}
