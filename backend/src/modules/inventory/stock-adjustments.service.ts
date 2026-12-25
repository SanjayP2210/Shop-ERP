import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { type BusinessDate, fromDate, toDate } from "../../common/business-date.ts";
import { type Decimal, exact } from "../../common/decimal.ts";
import { conflict, invalid } from "../../common/errors.ts";
import { type TenantClient, TenantDatabase, type TenantScope } from "../../database/tenant-database.ts";
import { containsText } from "../../database/text-filter.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import { AuditService, auditValues, changedValues } from "../audit/index.ts";
import { ProductLookupService } from "../catalog/index.ts";
import { DocumentDatesService, DocumentNumbersService, IdempotencyService } from "../settings/index.ts";
import { TenantsService } from "../tenants/index.ts";
import { mayViewCost } from "./cost-visibility.ts";
import type {
  CreateStockAdjustmentDto,
  ListStockAdjustmentsDto,
  UpdateStockAdjustmentDto,
} from "./dto/stock-adjustment.dto.ts";
import { StockLedgerService } from "./stock-ledger.service.ts";

/** What a user enters. */
const VALUES = {
  adjustmentType: true,
  adjustmentDate: true,
  productId: true,
  batchId: true,
  quantity: true,
  countedQuantity: true,
  unitCost: true,
  reason: true,
  notes: true,
} satisfies Prisma.StockAdjustmentSelect;
type Values = Prisma.StockAdjustmentGetPayload<{ select: typeof VALUES }>;

const ADJUSTMENT = {
  id: true,
  adjustmentNumber: true,
  adjustmentType: true,
  adjustmentDate: true,
  product: { select: { id: true, productCode: true, name: true, unit: { select: { symbol: true } } } },
  batch: { select: { id: true, batchNumber: true, expiryDate: true } },
  quantity: true,
  countedQuantity: true,
  reason: true,
  notes: true,
  status: true,
  confirmedAt: true,
  confirmedById: true,
  createdAt: true,
  createdById: true,
  updatedAt: true,
  updatedById: true,
} satisfies Prisma.StockAdjustmentSelect;

const visible = () => ({ ...ADJUSTMENT, unitCost: mayViewCost() });

type AdjustmentRow = Prisma.StockAdjustmentGetPayload<{ select: typeof ADJUSTMENT }> & { unitCost?: Decimal | null };

export type StockAdjustment = Omit<AdjustmentRow, "adjustmentDate" | "batch"> & {
  adjustmentDate: BusinessDate;
  batch: { id: string; batchNumber: string; expiryDate: BusinessDate | null } | null;
};

/** Opening stock and corrections. A draft changes no stock, and a confirmed one is never changed. */
@Injectable()
export class StockAdjustmentsService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly tenants: TenantsService,
    private readonly products: ProductLookupService,
    private readonly dates: DocumentDatesService,
    private readonly numbers: DocumentNumbersService,
    private readonly idempotency: IdempotencyService,
    private readonly ledger: StockLedgerService,
    private readonly audit: AuditService,
  ) {}

  async list(query: ListStockAdjustmentsDto): Promise<{ rows: StockAdjustment[]; total: number }> {
    const { search, status, productId, adjustmentType, reason, dateFrom, dateTo, sortBy, sortOrder } = query;
    return this.database.run(async (tx, { tenantId }) => {
      const where: Prisma.StockAdjustmentWhereInput = {
        tenantId,
        status,
        productId,
        adjustmentType,
        reason,
        adjustmentDate: { gte: dateFrom && toDate(dateFrom), lte: dateTo && toDate(dateTo) },
        ...(search && {
          OR: [
            { adjustmentNumber: containsText(search) },
            { product: { productCode: containsText(search) } },
            { product: { name: containsText(search) } },
          ],
        }),
      };
      const rows = await tx.stockAdjustment.findMany({
        where,
        select: visible(),
        orderBy: [{ [sortBy]: sortOrder }, { id: sortOrder }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      });
      return { rows: rows.map(view), total: await tx.stockAdjustment.count({ where }) };
    });
  }

  async get(id: string): Promise<StockAdjustment> {
    return this.database.run((tx, { tenantId }) => this.find(tx, tenantId, id));
  }

  async create(request: CreateStockAdjustmentDto, key: string | undefined): Promise<StockAdjustment> {
    return this.database.post(async (tx, scope) => {
      const id = await this.idempotency.once(tx, scope, key, "stock-adjustment.create", request, async () => {
        const values = await this.prepare(tx, scope.tenantId, {
          ...request,
          adjustmentType: request.adjustmentType ?? "ADJUSTMENT",
        });
        const { tenantId, userId } = scope;
        const { id } = await tx.stockAdjustment.create({
          data: { ...values, tenantId, createdById: userId, updatedById: userId },
          select: { id: true },
        });
        await this.record(tx, id, "create", { after: auditValues(forAudit(values)) });
        return id;
      });
      return this.find(tx, scope.tenantId, id);
    });
  }

  async update(id: string, request: UpdateStockAdjustmentDto): Promise<StockAdjustment> {
    return this.database.post(async (tx, { tenantId, userId }) => {
      const current = await this.lockDraft(tx, tenantId, id);
      const { quantity, countedQuantity, ...rest } = request;
      // Without a new quantity the old one stays, and a count is compared with the stock again.
      const amount =
        quantity !== undefined || countedQuantity !== undefined
          ? { quantity, countedQuantity }
          : current.countedQuantity
            ? { countedQuantity: current.countedQuantity.toFixed() }
            : { quantity: current.quantity.toFixed() };
      const { batchId, unitCost, reason, notes, productId, adjustmentType } = current;
      const values = await this.prepare(tx, tenantId, {
        adjustmentType,
        adjustmentDate: fromDate(current.adjustmentDate),
        productId,
        // The batch belongs to the product, so it does not outlive a change of it.
        batchId: rest.productId === undefined || rest.productId === productId ? batchId : null,
        unitCost: unitCost?.toFixed(),
        reason,
        notes,
        ...withoutUndefined(rest),
        ...amount,
      });
      const { before, after } = changedValues(forAudit(current), forAudit(values));
      if (Object.keys(after).length > 0) {
        await tx.stockAdjustment.update({
          where: { id, tenantId },
          data: { ...values, updatedById: userId },
          select: { id: true },
        });
        await this.record(tx, id, "update", { before, after });
      }
      return this.find(tx, tenantId, id);
    });
  }

  async delete(id: string): Promise<void> {
    await this.database.post(async (tx, { tenantId }) => {
      const current = await this.lockDraft(tx, tenantId, id);
      await this.record(tx, id, "delete-draft", { before: auditValues(forAudit(current)) });
      await tx.stockAdjustment.delete({ where: { id, tenantId }, select: { id: true } });
    });
  }

  /** Changes the stock. The number, the movement and the audit records are saved with it, or nothing is. */
  async confirm(id: string, key: string | undefined): Promise<StockAdjustment> {
    return this.database.post(async (tx, scope) => {
      await this.idempotency.once(tx, scope, key, "stock-adjustment.confirm", { id }, async () => {
        await this.postDraft(tx, scope, id);
        return id;
      });
      return this.find(tx, scope.tenantId, id);
    });
  }

  private async postDraft(tx: TenantClient, scope: TenantScope, id: string): Promise<void> {
    const { tenantId, userId } = scope;
    const { timezone } = await this.tenants.documentSettings(tx, { lock: true });
    const draft = await this.lockDraft(tx, tenantId, id);
    const { productId, batchId, quantity, countedQuantity, adjustmentType, unitCost, reason } = draft;
    const date = fromDate(draft.adjustmentDate);
    const year = await this.dates.yearForPosting(tx, tenantId, timezone, "adjustmentDate", date);

    await this.assertProduct(tx, tenantId, draft);
    if (adjustmentType === "OPENING_STOCK" && (await this.ledger.hasMoved(tx, tenantId, productId, batchId))) {
      throw new ConflictException({
        code: "STOCK_ALREADY_MOVED",
        message: "Opening stock can only be entered before any other stock. Use an adjustment instead",
      });
    }
    if (countedQuantity) {
      const counted = exact(countedQuantity).minus(quantity);
      const now = await this.ledger.quantity(tx, tenantId, productId, batchId);
      if (!counted.equals(now)) {
        const message = `The stock was ${counted.toFixed()} when it was counted and now is ${now.toFixed()}. Count and save again`;
        throw conflict("STOCK_CHANGED_SINCE_COUNT", "countedQuantity", message);
      }
    }

    const [movement] = await this.ledger.post(tx, scope, {
      date,
      document: { type: "stock_adjustment", id },
      entries: [
        {
          source: { movementType: adjustmentType, stockAdjustmentId: id },
          productId,
          batchId,
          quantity,
          unitCost,
          reason,
        },
      ],
    });
    const adjustmentNumber = await this.numbers.next(tx, tenantId, "STOCK_ADJUSTMENT", year);
    await tx.stockAdjustment.update({
      where: { id, tenantId },
      data: {
        status: "CONFIRMED",
        adjustmentNumber,
        financialYearId: year.id,
        unitCost: movement?.unitCost,
        confirmedAt: new Date(),
        confirmedById: userId,
        updatedById: userId,
      },
      select: { id: true },
    });
    await this.record(tx, id, "confirm", {
      before: { status: "DRAFT" },
      after: { status: "CONFIRMED", adjustmentNumber, unitCost: movement?.unitCost.toFixed() },
    });
  }

  /** Checks a draft and works out the change of stock. */
  private async prepare(
    tx: TenantClient,
    tenantId: string,
    { quantity, countedQuantity, ...request }: CreateStockAdjustmentDto & { adjustmentType: Values["adjustmentType"] },
  ): Promise<Values> {
    const { adjustmentType, adjustmentDate, productId, batchId = null, unitCost = null, notes = null } = request;
    const { reason = null } = request;
    const { timezone } = await this.tenants.documentSettings(tx, { lock: false });
    this.dates.assertNotInFuture(timezone, { adjustmentDate });
    if ((quantity === undefined) === (countedQuantity === undefined)) {
      throw invalid("QUANTITY_REQUIRED", "quantity", "Enter either quantity or countedQuantity");
    }
    await this.assertProduct(tx, tenantId, { productId, batchId, quantity: exact(quantity ?? countedQuantity ?? 0) });

    const change =
      quantity ?? exact(countedQuantity ?? 0).minus(await this.ledger.quantity(tx, tenantId, productId, batchId));
    const values: Values = {
      adjustmentType,
      adjustmentDate: toDate(adjustmentDate),
      productId,
      batchId,
      quantity: exact(change),
      countedQuantity: countedQuantity === undefined ? null : exact(countedQuantity),
      unitCost: unitCost === null ? null : exact(unitCost),
      reason,
      notes,
    };
    assertConsistent(values);
    return values;
  }

  /**
   * Locks the product, and checks that the batch and the decimals of the quantity fit it. An inactive one is
   * accepted, because what is left of it must still be written off.
   */
  private async assertProduct(
    tx: TenantClient,
    tenantId: string,
    { productId, batchId, quantity }: Pick<Values, "productId" | "batchId" | "quantity">,
  ): Promise<void> {
    const product = (await this.products.lock(tx, tenantId, [productId], "stock")).get(productId);
    if (!product) throw invalid("PRODUCT_NOT_AVAILABLE", "productId", "The business has no such product");
    if (quantity.decimalPlaces() > product.decimalPlaces) {
      const message = `A quantity in ${product.unitSymbol} can have at most ${product.decimalPlaces} decimals`;
      throw invalid("QUANTITY_TOO_PRECISE", "quantity", message);
    }
    if (product.trackBatches && batchId === null) {
      throw invalid("BATCH_REQUIRED", "batchId", "The product has batch tracking, so a batch is required");
    }
    if (batchId === null) return;
    if (!product.trackBatches) throw invalid("BATCH_NOT_TRACKED", "batchId", "The product has no batch tracking");
    const batch = await tx.productBatch.findFirst({
      where: { tenantId, productId, id: batchId },
      select: { id: true },
    });
    if (!batch) throw invalid("BATCH_NOT_AVAILABLE", "batchId", "The product has no such batch");
  }

  private async find(tx: TenantClient, tenantId: string, id: string): Promise<StockAdjustment> {
    const row = await tx.stockAdjustment.findFirst({ where: { tenantId, id }, select: visible() });
    if (!row) throw notFound();
    return view(row);
  }

  private async lockDraft(tx: TenantClient, tenantId: string, id: string): Promise<Values> {
    await tx.$queryRaw`
      SELECT 1 FROM stock_adjustments WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR UPDATE`;
    const row = await tx.stockAdjustment.findFirst({ where: { tenantId, id }, select: { ...VALUES, status: true } });
    if (!row) throw notFound();
    const { status, ...values } = row;
    if (status !== "DRAFT") {
      throw new ConflictException({
        code: "STOCK_ADJUSTMENT_NOT_DRAFT",
        message: "The stock adjustment is confirmed and can no longer be changed. Correct it with another one",
      });
    }
    return values;
  }

  private async record(
    tx: TenantClient,
    entityId: string,
    action: string,
    values: { before?: Prisma.InputJsonObject; after?: Prisma.InputJsonObject },
  ): Promise<void> {
    await this.audit.record(tx, {
      action: `stock-adjustment.${action}`,
      entityType: "stock_adjustment",
      entityId,
      ...values,
    });
  }
}

/** Which values fit together. None of this needs the database. */
function assertConsistent({ adjustmentType, quantity, unitCost, reason, notes }: Values): void {
  if (quantity.isZero()) throw invalid("NO_STOCK_CHANGE", "quantity", "The adjustment would not change the stock");
  if (quantity.isNegative() && unitCost) {
    throw invalid("UNIT_COST_NOT_ALLOWED", "unitCost", "Goods leave at the average cost, so no unit cost is entered");
  }
  if (adjustmentType === "OPENING_STOCK") {
    if (quantity.isNegative()) throw invalid("INVALID_QUANTITY", "quantity", "Opening stock must be greater than 0");
    if (!unitCost) throw invalid("UNIT_COST_REQUIRED", "unitCost", "Opening stock needs a unit cost");
    if (reason) throw invalid("REASON_NOT_ALLOWED", "reason", "Opening stock has no reason");
    return;
  }
  if (!reason) throw invalid("REASON_REQUIRED", "reason", "An adjustment needs a reason");
  if (reason === "OTHER" && !notes) throw invalid("NOTES_REQUIRED", "notes", "Explain the reason OTHER in the notes");
}

function view({ adjustmentDate, batch, ...row }: AdjustmentRow): StockAdjustment {
  return {
    ...row,
    adjustmentDate: fromDate(adjustmentDate),
    batch: batch && { ...batch, expiryDate: batch.expiryDate && fromDate(batch.expiryDate) },
  };
}

const forAudit = ({ adjustmentDate, ...values }: Values) => ({ ...values, adjustmentDate: fromDate(adjustmentDate) });

const withoutUndefined = <T extends object>(values: T): T =>
  Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)) as T;

const notFound = () =>
  new NotFoundException({ code: "STOCK_ADJUSTMENT_NOT_FOUND", message: "Stock adjustment not found" });
