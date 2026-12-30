import { applyDecorators } from "@nestjs/common";
import { Matches } from "class-validator";
import { Trim } from "../../common/decorators/validation.decorators.ts";
import type { TenantClient } from "../../database/tenant-database.ts";
import { Prisma } from "../../generated/prisma/client.ts";

const SERIES = {
  supplier: { prefix: "SUP-", table: Prisma.sql`suppliers`, column: Prisma.sql`supplier_code` },
  customer: { prefix: "CUS-", table: Prisma.sql`customers`, column: Prisma.sql`customer_code` },
};

/** Capital letters only, so that no two codes differ just in case. */
export const IsPartyCode = () =>
  applyDecorators(
    Trim(),
    Matches(/^[0-9A-Z][0-9A-Z./_-]{0,49}$/, {
      message: "$property must be 1 to 50 digits, capital letters or . / _ -, and start with a digit or letter",
    }),
  );

/**
 * Makes others who add a party of this kind to the business wait until the end of the transaction. Whoever looks for
 * an existing one before adding another takes it first.
 */
export async function lockNewParties(tx: TenantClient, tenantId: string, kind: keyof typeof SERIES): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${kind}-code:${tenantId}`}, 0))`;
}

/**
 * A free code such as `SUP-0012`, for a party entered without one. The number follows how many the
 * business has, and skips codes that were entered by hand.
 */
export async function nextPartyCode(tx: TenantClient, tenantId: string, kind: keyof typeof SERIES): Promise<string> {
  const { prefix, table, column } = SERIES[kind];
  // One at a time, or two would find the same code.
  await lockNewParties(tx, tenantId, kind);
  // Of n + 1 numbers, n parties cannot take all.
  const [next] = await tx.$queryRaw<{ code: string }[]>`
    SELECT candidate.code
    FROM (SELECT count(*) AS total FROM ${table} WHERE tenant_id = ${tenantId}::uuid) existing,
      generate_series(existing.total + 1, existing.total * 2 + 1) AS n,
      LATERAL (SELECT ${prefix}::text || lpad(n::text, greatest(4, length(n::text)), '0') AS code) candidate
    WHERE NOT EXISTS (SELECT FROM ${table} WHERE tenant_id = ${tenantId}::uuid AND ${column} = candidate.code)
    ORDER BY n LIMIT 1`;
  if (!next) throw new Error(`No free ${kind} code`);
  return next.code;
}
