import { ConflictException, Injectable } from "@nestjs/common";
import { type BusinessDate, fromDate, toDate } from "../../common/business-date.ts";
import { type Decimal, exact } from "../../common/decimal.ts";
import { conflict, invalid } from "../../common/errors.ts";
import { TenantDatabase, type TenantClient, type TenantScope } from "../../database/tenant-database.ts";
import { AuditService } from "../audit/index.ts";
import { ProductLookupService } from "../catalog/index.ts";
import type { CreateBatchDto } from "./dto/create-batch.dto.ts";

/** A batch as it is printed on the goods. */
export interface BatchDetails {
  productId: string;
  batchNumber: string;
  expiryDate?: BusinessDate | null;
  mrp?: string | null;
}

/** What a sale needs to know of a batch. */
export interface SellableBatch {
  id: string;
  productId: string;
  batchNumber: string;
  expiryDate: BusinessDate | null;
  mrp: Decimal | null;
}

interface BatchRow {
  id: string;
  batchNumber: string;
  expiryDate: Date | null;
  mrp: { toFixed(): string } | null;
}

/** Batches of products with batch tracking. Their number is unique per product, ignoring case and spaces. */
@Injectable()
export class BatchesService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly products: ProductLookupService,
    private readonly audit: AuditService,
  ) {}

  /** Before its first stock, for opening stock or goods found in a count. Purchases create their own. */
  async create(details: CreateBatchDto): Promise<string> {
    return this.database.post(async (tx, scope) => {
      const { productId } = details;
      // For stock, because a purchase that is confirmed meanwhile may bring the same batch.
      const product = (await this.products.lock(tx, scope.tenantId, [productId], "stock")).get(productId);
      if (!product) throw invalid("PRODUCT_NOT_AVAILABLE", "productId", "The business has no such product");
      if (!product.trackBatches) throw invalid("BATCH_NOT_TRACKED", "batchNumber", "The product has no batch tracking");
      if (await this.find(tx, scope.tenantId, details)) {
        throw conflict("BATCH_EXISTS", "batchNumber", "The product already has a batch with this number");
      }
      return this.insert(tx, scope, details);
    });
  }

  /** Batches by their ID, for other modules. IDs that the business does not have are missing. */
  async lookup(tx: TenantClient, tenantId: string, ids: readonly string[]): Promise<Map<string, SellableBatch>> {
    const rows = await tx.productBatch.findMany({
      where: { tenantId, id: { in: [...new Set(ids)] } },
      select: { id: true, productId: true, batchNumber: true, expiryDate: true, mrp: true },
    });
    return new Map(
      rows.map(({ expiryDate, ...batch }) => [batch.id, { ...batch, expiryDate: expiryDate && fromDate(expiryDate) }]),
    );
  }

  /**
   * The batch in which goods arrive, created if it is new. A batch has one expiry date and MRP: they are
   * added to a batch that had none, and refused if they differ.
   *
   * The product must be locked for stock, so that two purchases cannot create the same batch.
   *
   * @param field The line of the document that an error points to.
   */
  async receive(tx: TenantClient, scope: TenantScope, details: BatchDetails, field: string): Promise<string> {
    const batch = await this.find(tx, scope.tenantId, details);
    if (!batch) return this.insert(tx, scope, details);

    const known = { expiryDate: batch.expiryDate && fromDate(batch.expiryDate), mrp: batch.mrp?.toFixed() ?? null };
    const given = { expiryDate: details.expiryDate ?? null, mrp: details.mrp ? exact(details.mrp).toFixed() : null };
    const errors = (["expiryDate", "mrp"] as const)
      .filter((name) => known[name] !== null && given[name] !== null && known[name] !== given[name])
      .map((name) => ({
        field: `${field}.${name}`,
        message: `Batch ${batch.batchNumber} is already recorded with ${name} ${known[name]}`,
      }));
    if (errors.length > 0) {
      throw new ConflictException({
        code: "BATCH_MISMATCH",
        message: "A batch differs from the one already recorded with this number",
        errors,
      });
    }

    const added = {
      ...(known.expiryDate === null && given.expiryDate !== null && { expiryDate: given.expiryDate }),
      ...(known.mrp === null && given.mrp !== null && { mrp: given.mrp }),
    };
    if (Object.keys(added).length > 0) {
      const { expiryDate, mrp } = added;
      await tx.productBatch.update({
        where: { id: batch.id, tenantId: scope.tenantId },
        data: { expiryDate: expiryDate && toDate(expiryDate), mrp, updatedById: scope.userId },
        select: { id: true },
      });
      const before = Object.fromEntries(Object.keys(added).map((name) => [name, null]));
      await this.audit.record(tx, {
        action: "batch.update",
        entityType: "product_batch",
        entityId: batch.id,
        before,
        after: added,
      });
    }
    return batch.id;
  }

  /**
   * Corrects the expiry date and MRP of a batch whose goods all came with one purchase that is being corrected. If
   * the batch has goods from elsewhere, nothing happens here, and {@link receive} refuses what differs.
   *
   * @param purchaseItemIds The lines of the purchase that is corrected.
   */
  async correct(tx: TenantClient, scope: TenantScope, details: BatchDetails, purchaseItemIds: string[]): Promise<void> {
    const batch = await this.find(tx, scope.tenantId, details);
    if (!batch) return;
    const known = { expiryDate: batch.expiryDate && fromDate(batch.expiryDate), mrp: batch.mrp?.toFixed() ?? null };
    const given = { expiryDate: details.expiryDate ?? null, mrp: details.mrp ? exact(details.mrp).toFixed() : null };
    const changed = (["expiryDate", "mrp"] as const).filter(
      (name) => known[name] !== null && given[name] !== null && known[name] !== given[name],
    );
    if (changed.length === 0) return;
    const elsewhere = await tx.stockMovement.findFirst({
      where: {
        tenantId: scope.tenantId,
        productId: details.productId,
        batchId: batch.id,
        quantity: { gt: 0 },
        OR: [
          { movementType: { in: ["OPENING_STOCK", "ADJUSTMENT"] } },
          { purchaseItemId: { notIn: purchaseItemIds } },
          { purchaseCorrectionLine: { purchaseItemId: { notIn: purchaseItemIds } } },
        ],
      },
      select: { id: true },
    });
    if (elsewhere) return;
    const pick = (values: typeof known) => Object.fromEntries(changed.map((name) => [name, values[name]]));
    await tx.productBatch.update({
      where: { id: batch.id, tenantId: scope.tenantId },
      data: {
        ...(changed.includes("expiryDate") && { expiryDate: toDate(given.expiryDate!) }),
        ...(changed.includes("mrp") && { mrp: given.mrp }),
        updatedById: scope.userId,
      },
      select: { id: true },
    });
    await this.audit.record(tx, {
      action: "batch.update",
      entityType: "product_batch",
      entityId: batch.id,
      before: pick(known),
      after: pick(given),
    });
  }

  private async find(
    tx: TenantClient,
    tenantId: string,
    { productId, batchNumber }: BatchDetails,
  ): Promise<BatchRow | undefined> {
    const [batch] = await tx.$queryRaw<BatchRow[]>`
      SELECT id, batch_number AS "batchNumber", expiry_date AS "expiryDate", mrp FROM product_batches
      WHERE tenant_id = ${tenantId}::uuid AND product_id = ${productId}::uuid
        AND lower(btrim(batch_number)) = lower(btrim(${batchNumber}))`;
    return batch;
  }

  private async insert(
    tx: TenantClient,
    { tenantId, userId }: TenantScope,
    { productId, batchNumber, expiryDate = null, mrp = null }: BatchDetails,
  ): Promise<string> {
    const { id } = await tx.productBatch.create({
      data: {
        tenantId,
        productId,
        batchNumber,
        expiryDate: expiryDate && toDate(expiryDate),
        mrp,
        createdById: userId,
        updatedById: userId,
      },
      select: { id: true },
    });
    await this.audit.record(tx, {
      action: "batch.create",
      entityType: "product_batch",
      entityId: id,
      after: { productId, batchNumber, expiryDate, mrp },
    });
    return id;
  }
}
