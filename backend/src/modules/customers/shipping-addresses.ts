import { BadRequestException } from "@nestjs/common";
import type { TenantClient, TenantScope } from "../../database/tenant-database.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import type { ShippingAddressDto } from "./dto/shipping-address.dto.ts";

export const SHIPPING_ADDRESS = {
  id: true,
  label: true,
  address: true,
  stateCode: true,
  isDefault: true,
} satisfies Prisma.CustomerShippingAddressSelect;

export type ShippingAddress = Prisma.CustomerShippingAddressGetPayload<{ select: typeof SHIPPING_ADDRESS }>;

function invalid(message: string): BadRequestException {
  const errors = [{ field: "shippingAddresses", message }];
  return new BadRequestException({ code: "VALIDATION_FAILED", message: "Validation failed", errors });
}

/**
 * Makes `requested` the active addresses of a customer. The caller holds the lock on the customer.
 *
 * @param current The active addresses until now.
 * @returns Whether anything changed.
 */
export async function replaceShippingAddresses(
  tx: TenantClient,
  { tenantId, userId }: TenantScope,
  customerId: string,
  current: readonly ShippingAddress[],
  requested: readonly ShippingAddressDto[],
): Promise<boolean> {
  if (requested.filter(({ isDefault }) => isDefault).length > 1) {
    throw invalid("only one shipping address can be the default");
  }
  const existing = new Map(current.map((address) => [address.id, address]));
  const kept = requested.flatMap(({ id }) => id ?? []);
  // An address of another customer or business is as unknown as one that does not exist.
  if (kept.some((id) => !existing.has(id))) throw invalid("the customer has no active shipping address with this id");
  if (new Set(kept).size < kept.length) throw invalid("a shipping address can be listed only once");

  const removed = current.filter(({ id }) => !kept.includes(id));
  if (removed.length > 0) {
    await tx.customerShippingAddress.updateMany({
      where: { tenantId, customerId, id: { in: removed.map(({ id }) => id) } },
      data: { status: "INACTIVE", isDefault: false, updatedById: userId },
    });
  }
  let changed = removed.length > 0;

  // The new default last: the database never allows two, not even for a moment.
  for (const { id, ...values } of [...requested].sort((a, b) => Number(a.isDefault) - Number(b.isDefault))) {
    const old = id && existing.get(id);
    if (!old) {
      await tx.customerShippingAddress.create({
        data: { ...values, tenantId, customerId, createdById: userId, updatedById: userId },
      });
    } else if ((Object.keys(values) as (keyof typeof values)[]).some((field) => values[field] !== old[field])) {
      await tx.customerShippingAddress.update({ where: { id, tenantId }, data: { ...values, updatedById: userId } });
    } else {
      continue;
    }
    changed = true;
  }
  return changed;
}
