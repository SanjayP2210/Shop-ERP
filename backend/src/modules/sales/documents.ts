import { ConflictException } from "@nestjs/common";
import type { TenantClient } from "../../database/tenant-database.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import { invalid } from "../../common/errors.ts";

/** What the services of sales, dispatches and returns share. */

export const json = (values: object) => JSON.parse(JSON.stringify(values)) as Prisma.InputJsonObject;

/** The values of a PATCH request that were sent. */
export const given = <Request extends object>(request: Request) =>
  Object.fromEntries(Object.entries(request).filter(([, value]) => value !== undefined)) as Request;

export function assertQuantityFits(quantity: Prisma.Decimal, decimalPlaces: number, unit: string, field: string): void {
  if (quantity.decimalPlaces() > decimalPlaces) {
    const message = `A quantity in ${unit} can have at most ${decimalPlaces} decimals`;
    throw invalid("QUANTITY_TOO_PRECISE", field, message);
  }
}

/** Locks a sale of the business, so that its cancellation, dispatches and returns wait for each other. */
export async function lockSaleRow(tx: TenantClient, tenantId: string, id: string): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM sales WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR UPDATE`;
}

export const saleNotAvailable = () =>
  invalid("SALE_NOT_AVAILABLE", "saleId", "The business has no such confirmed sale");

export const notDraft = (code: string, what: string) =>
  new ConflictException({ code, message: `The ${what} is no longer a draft, so it cannot be changed or confirmed` });
