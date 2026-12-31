import { Injectable } from "@nestjs/common";
import type { TenantClient } from "../../database/tenant-database.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import type { GstTreatment, RecordStatus } from "../../generated/prisma/enums.ts";

/** What documents and stock need to know of a product. */
export interface LockedProduct {
  id: string;
  productCode: string;
  name: string;
  hsnCode: string | null;
  gstRate: Prisma.Decimal;
  /** Null if the rate is 0 and nobody has said why. */
  gstTreatment: GstTreatment | null;
  /** As entered, with or without GST. */
  sellingPrice: Prisma.Decimal;
  mrp: Prisma.Decimal | null;
  trackBatches: boolean;
  status: RecordStatus;
  unitSymbol: string;
  /** Decimals that a quantity may have. */
  decimalPlaces: number;
}

/** Products for other modules, inside their transaction. */
@Injectable()
export class ProductLookupService {
  /**
   * Reads products and locks them with their units, both in the order of their IDs, so that nothing here
   * changes until the transaction ends. IDs that the business does not have are missing from the result.
   *
   * @param purpose Movements of the same product also exclude each other with `"stock"`, because they share
   *   its average cost. A transaction that will post stock must ask for that the first time: two that both
   *   hold the weaker lock would block each other when they need the stronger one.
   */
  async lock(
    tx: TenantClient,
    tenantId: string,
    ids: readonly string[],
    purpose: "document" | "stock",
  ): Promise<Map<string, LockedProduct>> {
    const wanted = [...new Set(ids)];
    // Not FOR UPDATE for stock: that would also block foreign keys, and so every draft with the product.
    const products =
      purpose === "stock"
        ? await tx.$queryRaw<{ id: string; unitId: string }[]>`
            SELECT id, unit_id AS "unitId" FROM products
            WHERE tenant_id = ${tenantId}::uuid AND id = ANY(${wanted}::uuid[]) ORDER BY id FOR NO KEY UPDATE`
        : await tx.$queryRaw<{ id: string; unitId: string }[]>`
            SELECT id, unit_id AS "unitId" FROM products
            WHERE tenant_id = ${tenantId}::uuid AND id = ANY(${wanted}::uuid[]) ORDER BY id FOR SHARE`;
    await tx.$queryRaw`
      SELECT 1 FROM units WHERE tenant_id = ${tenantId}::uuid AND id = ANY(${products.map((p) => p.unitId)}::uuid[])
      ORDER BY id FOR SHARE`;
    return this.find(
      tx,
      tenantId,
      products.map(({ id }) => id),
    );
  }

  /** The same without a lock, for information only. */
  async find(tx: TenantClient, tenantId: string, ids: readonly string[]): Promise<Map<string, LockedProduct>> {
    const rows = await tx.product.findMany({
      where: { tenantId, id: { in: [...ids] } },
      select: {
        id: true,
        productCode: true,
        name: true,
        hsnCode: true,
        gstRate: true,
        gstTreatment: true,
        sellingPrice: true,
        mrp: true,
        trackBatches: true,
        status: true,
        unit: { select: { symbol: true, decimalPlaces: true } },
      },
    });
    return new Map(
      rows.map(({ unit, ...product }) => [
        product.id,
        { ...product, unitSymbol: unit.symbol, decimalPlaces: unit.decimalPlaces },
      ]),
    );
  }
}
