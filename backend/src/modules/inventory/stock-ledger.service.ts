import { ConflictException, Injectable } from "@nestjs/common";
import { type BusinessDate, toDate } from "../../common/business-date.ts";
import { type Decimal, ZERO, exact, fits } from "../../common/decimal.ts";
import { invalid } from "../../common/errors.ts";
import type { TenantClient, TenantScope } from "../../database/tenant-database.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import { AuditService } from "../audit/index.ts";
import { type LockedProduct, ProductLookupService } from "../catalog/index.ts";
import { averageAfterCorrection, averageAfterReceipt } from "./average-cost.ts";

/** The document line behind a movement. The database refuses a second movement for the same one. */
export type StockSource =
  | { movementType: "PURCHASE"; purchaseItemId: string }
  | { movementType: "PURCHASE_RETURN"; purchaseReturnItemId: string }
  | { movementType: "SALE"; saleItemId: string }
  | { movementType: "SALES_RETURN"; salesReturnItemId: string }
  | { movementType: "REVERSAL"; reversesMovementId: string }
  | { movementType: "PURCHASE_CORRECTION"; purchaseCorrectionLineId: string }
  | { movementType: "OPENING_STOCK" | "ADJUSTMENT"; stockAdjustmentId: string };

export interface StockEntry {
  source: StockSource;
  productId: string;
  /** Required for a product with batch tracking, and null for any other. */
  batchId: string | null;
  /** Positive for stock in, negative for stock out. 0 only with `correctedValue`. */
  quantity: Decimal;
  /** Of stock in only. Without it, the goods come in at the average cost. */
  unitCost?: Decimal | null;
  /** Of a corrected purchase: how much more all stock of the product is worth. `unitCost` is the corrected one. */
  correctedValue?: Decimal;
  reason?: string | null;
  /** The part of the document that an error points to, for example `items.0`. */
  field?: string;
}

export interface StockPosting {
  date: BusinessDate;
  /** For the audit log. */
  document: { type: string; id: string };
  entries: readonly StockEntry[];
}

export interface PostedMovement {
  /** Of stock in, what the goods cost. Of stock out, the average cost. */
  unitCost: Decimal;
}

interface Balance {
  id: string;
  productId: string;
  batchId: string | null;
  quantity: Decimal;
}

/**
 * The only writer of `stock_movements` and `inventory`. Other modules post their documents through it, in
 * their own transaction, so that a document and its stock are saved together or not at all.
 */
@Injectable()
export class StockLedgerService {
  constructor(
    private readonly products: ProductLookupService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Adds one movement per entry, in the given order, and brings the balances up to date. Refuses all of
   * them if stock would become negative.
   *
   * Movements of a product exclude each other from here to the end of the transaction. A caller that locks
   * the products itself must do so for `"stock"`.
   */
  async post(
    tx: TenantClient,
    { tenantId, userId }: TenantScope,
    { date, document, entries }: StockPosting,
  ): Promise<PostedMovement[]> {
    const productIds = [...new Set(entries.map(({ productId }) => productId))];
    const products = await this.products.lock(tx, tenantId, productIds, "stock");
    for (const entry of entries) assertValid(entry, products.get(entry.productId));

    const balances = await this.lockBalances(tx, tenantId, productIds, entries);
    const averages = await this.averageCosts(tx, tenantId, productIds);
    const totals = new Map<string, Decimal>();
    for (const { productId, quantity } of balances.values()) {
      totals.set(productId, exact(quantity).plus(totals.get(productId) ?? ZERO));
    }

    const posted: PostedMovement[] = [];
    const movements: Prisma.StockMovementCreateManyInput[] = [];
    const audited: Prisma.InputJsonObject[] = [];
    for (const { source, productId, batchId, quantity, reason = null, field, ...entry } of entries) {
      const balance = balances.get(balanceKey(productId, batchId));
      if (!balance) throw new Error("A stock balance was not created");
      const total = totals.get(productId) ?? ZERO;
      const previousQuantity = balance.quantity;
      const newQuantity = exact(previousQuantity).plus(quantity);
      if (newQuantity.isNegative()) throw insufficientStock(field, previousQuantity);
      if (!fits(newQuantity, 3))
        throw invalid("STOCK_TOO_HIGH", at(field, "quantity"), "The stock would become too high to record");

      const current = averages.get(productId);
      const { correctedValue } = entry;
      const received = quantity.isPositive();
      const unitCost = (received || correctedValue ? entry.unitCost : null) ?? current;
      if (!unitCost) {
        throw invalid("UNIT_COST_REQUIRED", "unitCost", "The product has no cost yet, so a unit cost is required");
      }
      // An extreme price for a tiny quantity, whose amount was rounded up.
      if (!fits(unitCost, 4))
        throw invalid("AMOUNT_TOO_HIGH", at(field, "unitPrice"), "The cost is too high to record");
      const stock = { quantity: total, averageCost: current ?? ZERO };
      const averageCost = correctedValue
        ? averageAfterCorrection(stock, { quantity, value: correctedValue })
        : received
          ? averageAfterReceipt(stock, { quantity, unitCost })
          : unitCost;
      if (!averageCost) throw costNotCorrectable();

      movements.push({
        tenantId,
        productId,
        batchId,
        quantity,
        previousQuantity,
        newQuantity,
        unitCost,
        averageCost,
        movementDate: toDate(date),
        reason,
        ...source,
        createdById: userId,
      });
      posted.push({ unitCost });
      audited.push({
        movementType: source.movementType,
        productId,
        batchId,
        quantity: quantity.toFixed(),
        newQuantity: newQuantity.toFixed(),
        unitCost: unitCost.toFixed(),
      });
      balance.quantity = newQuantity;
      totals.set(productId, exact(total).plus(quantity));
      averages.set(productId, averageCost);
    }

    // One statement, so that the posting sequence follows the order of the entries.
    await tx.stockMovement.createMany({ data: movements });
    await this.saveBalances(tx, tenantId, [...balances.values()]);
    await this.audit.record(tx, {
      action: "stock.post",
      entityType: document.type,
      entityId: document.id,
      after: { date, movements: audited },
    });
    return posted;
  }

  /**
   * Puts back what the lines of a sale took out, at the cost it left with, as new movements that each name
   * the one they reverse. The database refuses to reverse a movement twice.
   */
  async reverseSale(
    tx: TenantClient,
    scope: TenantScope,
    { saleId, date, reason }: { saleId: string; date: BusinessDate; reason: string },
  ): Promise<void> {
    const movements = await tx.stockMovement.findMany({
      where: { tenantId: scope.tenantId, saleItem: { saleId } },
      select: { id: true, productId: true, batchId: true, quantity: true, unitCost: true },
      orderBy: { postingSeq: "asc" },
    });
    await this.post(tx, scope, {
      date,
      document: { type: "sale", id: saleId },
      entries: movements.map(({ id, productId, batchId, quantity, unitCost }) => ({
        source: { movementType: "REVERSAL", reversesMovementId: id },
        productId,
        batchId,
        quantity: quantity.negated(),
        unitCost,
        reason,
      })),
    });
  }

  /**
   * How many goods of these purchase lines are still in stock.
   *
   * Goods are not marked with the purchase they came with. Within the batch, or the product without batches, the
   * earliest are taken to leave first, so that no goods of another purchase count. Whatever came later is still there
   * before anything of these lines is. Stock adjustments that came later count together, because a wrong one is undone
   * by an opposite one.
   */
  async remainingOfPurchase(
    tx: TenantClient,
    tenantId: string,
    purchaseItemIds: readonly string[],
  ): Promise<Map<string, Decimal>> {
    const rows = await tx.$queryRaw<{ id: string; remaining: Decimal }[]>`
      WITH lines AS (
        SELECT * FROM purchase_items WHERE tenant_id = ${tenantId}::uuid AND id = ANY(${purchaseItemIds}::uuid[])
      ), received AS (
        SELECT i.id, i.product_id, i.batch_id, i.quantity - i.returned_quantity AS quantity, min(m.posting_seq) AS seq
        FROM purchase_items i
        LEFT JOIN purchase_correction_lines l ON l.tenant_id = i.tenant_id AND l.purchase_item_id = i.id
        JOIN stock_movements m ON m.tenant_id = i.tenant_id
          AND (m.purchase_item_id = i.id OR m.purchase_correction_line_id = l.id)
        WHERE i.tenant_id = ${tenantId}::uuid AND i.product_id IN (SELECT product_id FROM lines)
        GROUP BY i.id
      )
      SELECT i.id, greatest(0, least(i.quantity, coalesce(s.quantity, 0)
        - (SELECT coalesce(sum(r.quantity), 0) FROM received r
           WHERE r.product_id = i.product_id AND r.batch_id IS NOT DISTINCT FROM i.batch_id AND r.seq > own.seq)
        - (SELECT greatest(coalesce(sum(m.quantity), 0), 0) FROM stock_movements m
           WHERE m.tenant_id = i.tenant_id AND m.product_id = i.product_id AND m.batch_id IS NOT DISTINCT FROM i.batch_id
             AND m.movement_type IN ('OPENING_STOCK', 'ADJUSTMENT') AND m.posting_seq > own.seq)
      )) AS remaining
      FROM lines i
      JOIN received own ON own.id = i.id
      LEFT JOIN inventory s ON s.tenant_id = i.tenant_id AND s.product_id = i.product_id
        AND s.batch_id IS NOT DISTINCT FROM i.batch_id`;
    return new Map(rows.map(({ id, remaining }) => [id, exact(remaining)]));
  }

  /**
   * What the goods that came back after the latest correction of each line carry too little: they left with the cost
   * of that time, and not with the one the line has now.
   *
   * @returns Only the lines that have such goods: how many, and the value they lack, which is negative if they carry
   * too much. `gone` is how many goods of the line had left at that correction.
   */
  async returnedSinceCorrection(
    tx: TenantClient,
    tenantId: string,
    purchaseItemIds: readonly string[],
  ): Promise<Map<string, { quantity: Decimal; value: Decimal; gone: Decimal }>> {
    const rows = await tx.$queryRaw<{ id: string; quantity: Decimal; value: Decimal; gone: Decimal }[]>`
      WITH latest AS (
        SELECT DISTINCT ON (purchase_item_id) purchase_item_id AS id, product_id, batch_id, stock_position, new_unit_cost,
          previous_quantity - remaining_quantity AS gone
        FROM purchase_correction_lines
        WHERE tenant_id = ${tenantId}::uuid AND purchase_item_id = ANY(${purchaseItemIds}::uuid[])
        ORDER BY purchase_item_id, stock_position DESC
      )
      SELECT latest.id, latest.gone, sum(m.quantity) AS quantity,
        sum(m.quantity * (latest.new_unit_cost - was.cost)) AS value
      FROM latest
      JOIN stock_movements m ON m.tenant_id = ${tenantId}::uuid AND m.product_id = latest.product_id
        AND m.batch_id IS NOT DISTINCT FROM latest.batch_id AND m.posting_seq > latest.stock_position
        AND m.movement_type IN ('SALES_RETURN', 'REVERSAL') AND m.quantity > 0
      LEFT JOIN sales_return_items r ON r.tenant_id = m.tenant_id AND r.id = m.sales_return_item_id
      JOIN stock_movements sold ON sold.tenant_id = m.tenant_id AND sold.product_id = m.product_id
        AND sold.movement_type = 'SALE' AND (sold.id = m.reverses_movement_id OR sold.sale_item_id = r.sale_item_id)
      -- The cost of the line when the goods left: what the first correction after that changed it from.
      CROSS JOIN LATERAL (
        SELECT c.previous_unit_cost AS cost FROM purchase_correction_lines c
        WHERE c.tenant_id = m.tenant_id AND c.purchase_item_id = latest.id AND c.stock_position > sold.posting_seq
        ORDER BY c.stock_position LIMIT 1
      ) was
      -- Only goods that left after the line was in stock can be its goods.
      WHERE EXISTS (
        SELECT FROM stock_movements o
        LEFT JOIN purchase_correction_lines l ON l.tenant_id = o.tenant_id AND l.id = o.purchase_correction_line_id
        WHERE o.tenant_id = m.tenant_id AND o.product_id = m.product_id AND o.posting_seq < sold.posting_seq
          AND latest.id IN (o.purchase_item_id, l.purchase_item_id)
      )
      GROUP BY latest.id, latest.gone`;
    return new Map(
      rows.map(({ id, quantity, value, gone }) => [
        id,
        { quantity: exact(quantity), value: exact(value), gone: exact(gone) },
      ]),
    );
  }

  /** Whether stock of the product, in this batch or without one, has ever moved. The product must be locked. */
  async hasMoved(tx: TenantClient, tenantId: string, productId: string, batchId: string | null): Promise<boolean> {
    const where = { tenantId, productId, batchId };
    return (await tx.stockMovement.findFirst({ where, select: { id: true } })) !== null;
  }

  /** Current stock in this batch, or without one. */
  async quantity(tx: TenantClient, tenantId: string, productId: string, batchId: string | null): Promise<Decimal> {
    const where = { tenantId, productId, batchId };
    return (await tx.inventory.findFirst({ where, select: { quantity: true } }))?.quantity ?? ZERO;
  }

  /** All balances of the products, because their batches share an average cost. Missing ones are created first. */
  private async lockBalances(
    tx: TenantClient,
    tenantId: string,
    productIds: string[],
    entries: readonly StockEntry[],
  ): Promise<Map<string, Balance>> {
    const needed = new Map(
      entries.map(({ productId, batchId }) => [balanceKey(productId, batchId), { productId, batchId }]),
    );
    await tx.inventory.createMany({
      data: [...needed.values()].map((key) => ({ tenantId, ...key })),
      skipDuplicates: true,
    });
    const rows = await tx.$queryRaw<Balance[]>`
      SELECT id, product_id AS "productId", batch_id AS "batchId", quantity FROM inventory
      WHERE tenant_id = ${tenantId}::uuid AND product_id = ANY(${productIds}::uuid[])
      ORDER BY product_id, batch_id FOR UPDATE`;
    return new Map(rows.map((row) => [balanceKey(row.productId, row.batchId), row]));
  }

  /** The latest movement has it. A product whose stock never moved is missing. */
  private async averageCosts(tx: TenantClient, tenantId: string, productIds: string[]): Promise<Map<string, Decimal>> {
    const rows = await tx.$queryRaw<{ productId: string; averageCost: Decimal }[]>`
      SELECT p.id AS "productId", latest.average_cost AS "averageCost"
      FROM unnest(${productIds}::uuid[]) AS p(id)
      CROSS JOIN LATERAL (
        SELECT average_cost FROM stock_movements
        WHERE tenant_id = ${tenantId}::uuid AND product_id = p.id
        ORDER BY posting_seq DESC LIMIT 1
      ) latest`;
    return new Map(rows.map(({ productId, averageCost }) => [productId, averageCost]));
  }

  private async saveBalances(tx: TenantClient, tenantId: string, balances: Balance[]): Promise<void> {
    await tx.$executeRaw`
      UPDATE inventory i SET quantity = b.quantity, updated_at = now()
      FROM unnest(${balances.map(({ id }) => id)}::uuid[], ${balances.map(({ quantity }) => quantity.toFixed())}::numeric[])
        AS b(id, quantity)
      WHERE i.tenant_id = ${tenantId}::uuid AND i.id = b.id AND i.quantity <> b.quantity`;
  }
}

const balanceKey = (productId: string, batchId: string | null) => `${productId}/${batchId ?? ""}`;

/** Callers check what users enter. This keeps the ledger right if one forgets. */
function assertValid({ quantity, batchId, correctedValue }: StockEntry, product: LockedProduct | undefined): void {
  if (!product) throw new Error("Stock of an unknown product cannot move");
  if ((quantity.isZero() && !correctedValue) || quantity.decimalPlaces() > product.decimalPlaces) {
    throw new Error("The quantity of a stock movement does not fit the unit of its product");
  }
  if (product.trackBatches !== (batchId !== null)) {
    throw new Error("A stock movement needs a batch exactly when its product has batch tracking");
  }
}

const at = (field: string | undefined, name: string) => (field ? `${field}.${name}` : name);

const costNotCorrectable = () =>
  new ConflictException({
    code: "COST_NOT_CORRECTABLE",
    message:
      "Goods have left the stock at their previous cost, so the rest would be worth less than nothing. " +
      "Use a purchase return or ask the accountant",
  });

function insufficientStock(field: string | undefined, available: Decimal): ConflictException {
  return new ConflictException({
    code: "INSUFFICIENT_STOCK",
    message: "There is not enough stock",
    errors: [{ field: at(field, "quantity"), message: `Only ${available.toFixed()} in stock` }],
  });
}
