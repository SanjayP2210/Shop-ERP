import type { TenantClient } from "../../database/tenant-database.ts";

/**
 * Whether stock of any of these products has ever moved. The `inventory` module will own the movements.
 * It depends on this one and cannot be asked, so they are read here, and never written.
 *
 * @param products One product, or all that use a unit.
 */
export async function haveStockMovements(
  tx: TenantClient,
  products: { tenantId: string } & ({ id: string } | { unitId: string }),
): Promise<boolean> {
  const moved = await tx.product.findFirst({
    where: { ...products, stockMovements: { some: {} } },
    select: { id: true },
  });
  return moved !== null;
}
