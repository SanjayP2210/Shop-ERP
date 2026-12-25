import { ConflictException } from "@nestjs/common";
import type { TenantClient } from "../../database/tenant-database.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import { type Decimal, exact } from "../../common/decimal.ts";
import { invalid } from "../../common/errors.ts";
import type { LineEvent } from "./dispatch-status.ts";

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

/** The active dispatches and confirmed returns of a locked sale, by the ID of the line. */
export async function lineEvents(
  tx: TenantClient,
  tenantId: string,
  saleId: string,
): Promise<ReadonlyMap<string, LineEvent[]>> {
  const lines = { select: { saleItemId: true, quantity: true } };
  const dispatches = await tx.dispatch.findMany({
    where: { tenantId, saleId, status: "ACTIVE" },
    select: { id: true, dispatchDate: true, createdAt: true, items: lines },
  });
  const returns = await tx.salesReturn.findMany({
    where: { tenantId, saleId, status: "CONFIRMED" },
    select: { id: true, returnDate: true, createdAt: true, confirmedAt: true, items: lines },
  });
  const documents = [
    ...dispatches.map(({ id, dispatchDate, createdAt, items }) => {
      const times = { date: dispatchDate, enteredAt: createdAt, confirmedAt: createdAt };
      return { type: "DISPATCH" as const, documentId: id, ...times, items };
    }),
    ...returns.map(({ id, returnDate, createdAt, confirmedAt, items }) => {
      const times = { date: returnDate, enteredAt: createdAt, confirmedAt: confirmedAt! };
      return { type: "RETURN" as const, documentId: id, ...times, items };
    }),
  ];
  const events = new Map<string, LineEvent[]>();
  for (const { items, ...document } of documents) {
    for (const { saleItemId, quantity } of items) {
      events.set(saleItemId, [...(events.get(saleItemId) ?? []), { ...document, quantity }]);
    }
  }
  return events;
}

/** For the audit log: what of these lines can no longer be dispatched. */
export const noLongerDispatchable = (
  lines: { saleItemId: string; previously: Decimal; dispatchableQuantity: Decimal }[],
) =>
  lines
    .filter(({ previously, dispatchableQuantity }) => !previously.equals(dispatchableQuantity))
    .map(({ saleItemId, previously, dispatchableQuantity }) => {
      return { saleItemId, quantity: exact(previously).minus(dispatchableQuantity).toFixed() };
    });

export const saleNotAvailable = () =>
  invalid("SALE_NOT_AVAILABLE", "saleId", "The business has no such confirmed sale");

export const notDraft = (code: string, what: string) =>
  new ConflictException({ code, message: `The ${what} is no longer a draft, so it cannot be changed or confirmed` });
