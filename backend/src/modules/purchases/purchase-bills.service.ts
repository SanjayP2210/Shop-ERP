import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { type BusinessDate, fromDate, toDate, today } from "../../common/business-date.ts";
import { type Decimal, ZERO, exact, sum } from "../../common/decimal.ts";
import { conflict, invalid } from "../../common/errors.ts";
import type { FieldError } from "../../common/types/api-response.ts";
import { type TenantClient, TenantDatabase, type TenantScope } from "../../database/tenant-database.ts";
import { containsText } from "../../database/text-filter.ts";
import { violatedIndex } from "../../database/unique-violation.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import { SupplierLedgerService } from "../accounting/index.ts";
import { AuditService } from "../audit/index.ts";
import { type LockedProduct, ProductLookupService } from "../catalog/index.ts";
import { BatchesService, StockLedgerService, mayViewCost } from "../inventory/index.ts";
import { DocumentDatesService, DocumentNumbersService, IdempotencyService } from "../settings/index.ts";
import { SuppliersService } from "../suppliers/index.ts";
import { type DocumentSettings, TenantsService } from "../tenants/index.ts";
import type {
  AmendPurchaseBillDto,
  CreatePurchaseBillDto,
  ListPurchaseBillsDto,
  PurchaseItemDto,
  UpdatePurchaseBillDto,
} from "./dto/purchase-bill.dto.ts";
import { EDIT_DAYS, editableUntil, isEditWindowOpen } from "./edit-window.ts";
import { calculatePurchase } from "./purchase-calculation.ts";
import { type LineCorrection, correctLine, unitCostOf } from "./purchase-correction.ts";

/** Every amount, because each of them reveals the cost of the goods. */
const billAmounts = (visible: boolean) => ({
  subtotal: visible,
  invoiceDiscountAmount: visible,
  discountAmount: visible,
  taxableAmount: visible,
  cgstAmount: visible,
  sgstAmount: visible,
  igstAmount: visible,
  totalTax: visible,
  roundOff: visible,
  grandTotal: visible,
  paidAmount: visible,
  creditedAmount: visible,
  outstandingAmount: visible,
});
const itemAmounts = (visible: boolean) => ({
  unitPrice: visible,
  grossAmount: visible,
  lineDiscountAmount: visible,
  invoiceDiscountShare: visible,
  taxableAmount: visible,
  cgstAmount: visible,
  sgstAmount: visible,
  igstAmount: visible,
  lineTotal: visible,
});
type BillAmounts = Partial<Record<keyof ReturnType<typeof billAmounts>, Decimal>>;
type ItemAmounts = Partial<Record<keyof ReturnType<typeof itemAmounts>, Decimal>>;

const BILL = {
  id: true,
  purchaseNumber: true,
  supplierInvoiceNumber: true,
  invoiceDate: true,
  purchaseDate: true,
  revision: true,
  modifiedBillDate: true,
  supplierId: true,
  supplierName: true,
  supplierGstin: true,
  supplierStateCode: true,
  supplyType: true,
  paymentStatus: true,
  status: true,
  notes: true,
  financialYear: { select: { id: true, name: true } },
  confirmedAt: true,
  confirmedById: true,
  cancelledAt: true,
  cancelledById: true,
  cancellationReason: true,
  createdAt: true,
  createdById: true,
  updatedAt: true,
  updatedById: true,
} satisfies Prisma.PurchaseSelect;

const ITEM = {
  id: true,
  lineNumber: true,
  productId: true,
  productCode: true,
  productName: true,
  hsnCode: true,
  unitSymbol: true,
  batchId: true,
  batchNumber: true,
  expiryDate: true,
  mrp: true,
  quantity: true,
  returnedQuantity: true,
  gstRate: true,
} satisfies Prisma.PurchaseItemSelect;

type Dated<Row, Fields extends keyof Row> = Omit<Row, Fields> & Record<Fields, BusinessDate>;
type ItemRow = Prisma.PurchaseItemGetPayload<{ select: typeof ITEM }> & ItemAmounts;

/** In a list, without the lines. Amounts are absent for users who may not see costs, not null. */
export type PurchaseBill = Omit<
  Dated<Prisma.PurchaseGetPayload<{ select: typeof BILL }>, "invoiceDate" | "purchaseDate">,
  "modifiedBillDate"
> &
  BillAmounts & {
    /** The day of the last correction. `invoiceDate`, the date of the bill, never changes. */
    modifiedBillDate: BusinessDate | null;
  };
export type PurchaseBillDetails = PurchaseBill & {
  supplierAddress: string | null;
  /** The last day on which the bill can be edited. */
  editableUntil: BusinessDate;
  /** Why it cannot be edited now, or null if it can. A draft is changed, a confirmed bill is corrected. */
  editBlockedBy: EditBlock | null;
  items: (Omit<ItemRow, "expiryDate"> & { expiryDate: BusinessDate | null })[];
};

export type EditBlock = "CANCELLED" | "WINDOW_CLOSED" | "RETURNS" | "PAYMENTS";

/** What decides whether a bill can be edited. */
const EDITING = {
  status: true,
  createdAt: true,
  paymentStatus: true,
  grandTotal: true,
  returns: { where: { status: { not: "CANCELLED" } }, select: { id: true }, take: 1 },
} satisfies Prisma.PurchaseSelect;
type Editing = Prisma.PurchaseGetPayload<{ select: typeof EDITING }>;

export interface SavedPurchaseBill {
  bill: PurchaseBillDetails;
  warnings: FieldError[];
}

/** What a bill takes over from its supplier and products, and keeps when they change. */
const COPIED_FROM_SUPPLIER = {
  supplierName: true,
  supplierGstin: true,
  supplierStateCode: true,
  supplierAddress: true,
} satisfies Prisma.PurchaseSelect;
const COPIED_FROM_PRODUCT = {
  productName: true,
  productCode: true,
  hsnCode: true,
  unitSymbol: true,
} satisfies Prisma.PurchaseItemSelect;

/** What a user enters, as it is saved. */
const VALUES = {
  supplierId: true,
  supplierInvoiceNumber: true,
  invoiceDate: true,
  purchaseDate: true,
  supplyType: true,
  invoiceDiscountAmount: true,
  roundOff: true,
  grandTotal: true,
  notes: true,
  items: {
    select: {
      productId: true,
      quantity: true,
      unitPrice: true,
      lineDiscountAmount: true,
      gstRate: true,
      batchNumber: true,
      expiryDate: true,
      mrp: true,
    },
    orderBy: { lineNumber: "asc" },
  },
} satisfies Prisma.PurchaseSelect;
type Values = Prisma.PurchaseGetPayload<{ select: typeof VALUES }>;

/** A bill that was checked and calculated, but not saved. */
type Prepared = Awaited<ReturnType<PurchaseBillsService["prepare"]>>;

/** What the history keeps of a bill besides {@link COPIED_FROM_SUPPLIER}. */
const VERSION = {
  supplierInvoiceNumber: true,
  invoiceDate: true,
  purchaseDate: true,
  supplyType: true,
  notes: true,
  subtotal: true,
  invoiceDiscountAmount: true,
  discountAmount: true,
  taxableAmount: true,
  cgstAmount: true,
  sgstAmount: true,
  igstAmount: true,
  totalTax: true,
  roundOff: true,
  grandTotal: true,
} satisfies Prisma.PurchaseSelect;
const VERSION_ITEM = {
  ...COPIED_FROM_PRODUCT,
  ...VALUES.items.select,
  grossAmount: true,
  invoiceDiscountShare: true,
  taxableAmount: true,
  cgstAmount: true,
  sgstAmount: true,
  igstAmount: true,
  lineTotal: true,
} satisfies Prisma.PurchaseItemSelect;
const CONFIRMED_ITEM = { ...VERSION_ITEM, id: true, batchId: true } satisfies Prisma.PurchaseItemSelect;
type ConfirmedItem = Prisma.PurchaseItemGetPayload<{ select: typeof CONFIRMED_ITEM }>;

/** A line of a corrected bill. */
interface CorrectedLine {
  id: string;
  isNew: boolean;
  productId: string;
  batchId: string | null;
  /** Undefined for a line that is taken off the bill. */
  item?: Prepared["items"][number];
  /** Undefined if its goods are the same as before. */
  change?: LineCorrection;
}

/** The lines that corrections took off a bill are numbered from here. A bill has at most 200 others. */
const REMOVED_LINES = 10_000;
const NO_GOODS = {
  quantity: ZERO,
  grossAmount: ZERO,
  lineDiscountAmount: ZERO,
  invoiceDiscountShare: ZERO,
  taxableAmount: ZERO,
  cgstAmount: ZERO,
  sgstAmount: ZERO,
  igstAmount: ZERO,
  lineTotal: ZERO,
};

/** Without the values for users who may not see costs, because nearly all of them reveal the cost of the goods. */
const correctionFields = (visible: boolean) =>
  ({
    id: true,
    revision: true,
    purchaseNumber: true,
    billDate: true,
    modifiedBillDate: true,
    reason: true,
    createdAt: true,
    createdById: true,
    before: visible,
    after: visible,
    totalDifference: visible,
    costDifference: visible,
    stockAdjustment: visible,
    ledgerEntry: { select: { id: true } },
    lines: {
      select: {
        purchaseItemId: true,
        previousQuantity: true,
        newQuantity: true,
        remainingQuantity: true,
        previousUnitCost: visible,
        newUnitCost: visible,
        costDifference: visible,
        stockAdjustment: visible,
        purchaseItem: { select: { productId: true, productName: true, unitSymbol: true, batchNumber: true } },
        stockMovement: { select: { id: true } },
      },
      orderBy: { purchaseItem: { lineNumber: "asc" } },
    },
  }) satisfies Prisma.PurchaseCorrectionSelect;

export interface PurchaseCorrectionView {
  id: string;
  revision: number;
  purchaseNumber: string;
  billDate: BusinessDate;
  modifiedBillDate: BusinessDate;
  reason: string;
  createdAt: Date;
  createdById: string;
  /** Like all amounts and costs here, absent for users who may not see costs. */
  before?: Prisma.JsonValue;
  after?: Prisma.JsonValue;
  totalDifference?: Decimal;
  costDifference?: Decimal;
  /** What of it was added to the cost of goods in stock. The rest is only recorded here. */
  stockAdjustment?: Decimal;
  ledgerEntryId: string | null;
  lines: {
    purchaseItemId: string;
    productName: string;
    unitSymbol: string;
    batchNumber: string | null;
    previousQuantity: Decimal;
    newQuantity: Decimal;
    remainingQuantity: Decimal;
    previousUnitCost?: Decimal;
    newUnitCost?: Decimal;
    costDifference?: Decimal;
    stockAdjustment?: Decimal;
    /** Null if none of the goods were left, so that nothing was posted. */
    stockMovementId: string | null;
  }[];
}

/**
 * Purchase bills and the stock they bring. Only drafts are changed freely. A confirmed bill is corrected with a return,
 * or for 30 days by {@link PurchaseBillsService.amend}, which keeps every version of it.
 */
@Injectable()
export class PurchaseBillsService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly tenants: TenantsService,
    private readonly suppliers: SuppliersService,
    private readonly products: ProductLookupService,
    private readonly dates: DocumentDatesService,
    private readonly numbers: DocumentNumbersService,
    private readonly idempotency: IdempotencyService,
    private readonly batches: BatchesService,
    private readonly stock: StockLedgerService,
    private readonly supplierLedger: SupplierLedgerService,
    private readonly audit: AuditService,
  ) {}

  async list(query: ListPurchaseBillsDto): Promise<{ rows: PurchaseBill[]; total: number }> {
    const { search, status, supplierId, productId, paymentStatus, dateFrom, dateTo, sortBy, sortOrder } = query;
    return this.database.run(async (tx, { tenantId }) => {
      const where: Prisma.PurchaseWhereInput = {
        tenantId,
        status,
        supplierId,
        paymentStatus,
        purchaseDate: { gte: dateFrom && toDate(dateFrom), lte: dateTo && toDate(dateTo) },
        ...(productId && { items: { some: { productId, quantity: { gt: 0 } } } }),
        ...(search && {
          OR: [
            { purchaseNumber: containsText(search) },
            { supplierInvoiceNumber: containsText(search) },
            { supplierName: containsText(search) },
          ],
        }),
      };
      const rows = await tx.purchase.findMany({
        where,
        select: { ...BILL, ...billAmounts(mayViewCost()) },
        orderBy: [{ [sortBy]: sortOrder }, { id: sortOrder }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      });
      return { rows: rows.map(viewBill), total: await tx.purchase.count({ where }) };
    });
  }

  async get(id: string): Promise<PurchaseBillDetails> {
    return this.database.run((tx, { tenantId }) => this.find(tx, tenantId, id));
  }

  async create(request: CreatePurchaseBillDto, key: string | undefined): Promise<SavedPurchaseBill> {
    return this.database.post(async (tx, scope) => {
      const { tenantId, userId } = scope;
      const id = await this.idempotency.once(tx, scope, key, "purchase.create", request, async () => {
        const settings = await this.tenants.documentSettings(tx, { lock: true });
        const bill = await this.prepare(tx, tenantId, settings, request, "document");
        const { id } = await tx.purchase.create({
          data: { ...bill.header, tenantId, createdById: userId, updatedById: userId },
          select: { id: true },
        });
        await this.saveItems(tx, tenantId, id, bill.items, []);
        await this.record(tx, id, "create", { after: snapshot(bill) });
        return id;
      });
      return this.saved(tx, tenantId, id);
    });
  }

  /**
   * Corrects a confirmed bill in place within {@link EDIT_DAYS} days. It keeps its number, supplier and dates, and the
   * version before is kept in its history. All of it is saved together, or nothing is.
   *
   * Everything that changes is posted today, as new records for the difference: goods that are still in stock get the
   * corrected cost, and the supplier is owed the corrected total. Goods that were sold keep the cost they left with,
   * and their part of the difference is only in the history.
   *
   * @param revision Of the version that the user has seen.
   */
  async amend(
    id: string,
    { reason, revision, ...request }: AmendPurchaseBillDto,
    key: string | undefined,
  ): Promise<SavedPurchaseBill> {
    return this.database.post(async (tx, scope) => {
      const { tenantId, userId } = scope;
      const body = { id, reason, revision, ...request };
      await this.idempotency.once(tx, scope, key, "purchase.amend", body, async () => {
        const settings = await this.tenants.documentSettings(tx, { lock: true });
        const bill = await this.lockForAmendment(tx, tenantId, id, settings);
        if (bill.revision !== revision) {
          const message =
            "The bill was corrected after you opened it. Load it again, and check it before you change it";
          throw new ConflictException({ code: "PURCHASE_BILL_OUTDATED", message });
        }
        await this.dates.assertYearOpen(tx, tenantId, bill.financialYearId!);
        const date = today(settings.timezone);
        await this.dates.yearForPosting(tx, tenantId, settings.timezone, "modifiedBillDate", date);

        // The products of both versions at once, because a stronger lock later could block another posting.
        const productIds = [...bill.items, ...request.items].map(({ productId }) => productId);
        await this.products.lock(tx, tenantId, productIds, "stock");
        const { supplierId, invoiceDate, purchaseDate } = bill;
        const kept = { supplierId, invoiceDate: fromDate(invoiceDate), purchaseDate: fromDate(purchaseDate) };
        const corrected = await this.prepare(tx, tenantId, settings, { ...request, ...kept }, "stock");
        const [before, after] = differences(snapshot(bill), snapshot(corrected));
        // For example the GSTIN of the supplier, which may have been missing when the bill was confirmed.
        const isCopiedSame = copiedDetails(bill, bill.items) === copiedDetails(corrected.header, corrected.items);
        if (Object.keys(after).length === 0 && isCopiedSame) {
          throw new BadRequestException({ code: "NOTHING_CHANGED", message: "The bill is the same as before" });
        }

        const itemIds = [...bill.items.map((item) => item.id), ...bill.removedItemIds];
        const batchIds: (string | null)[] = corrected.items.map(() => null);
        const batches: { batch: Parameters<BatchesService["receive"]>[2]; index: number }[] = [];
        for (const [index, { productId, batchNumber, expiryDate, mrp }] of corrected.items.entries()) {
          if (batchNumber === null) continue;
          const batch = { productId, batchNumber, expiryDate: expiryDate && fromDate(expiryDate), mrp: mrp?.toFixed() };
          await this.batches.correct(tx, scope, batch, itemIds);
          batches.push({ batch, index });
        }
        // Only after every line has had its say, so that two lines of one batch which differ are refused.
        for (const { batch, index } of batches) {
          batchIds[index] = await this.batches.receive(tx, scope, batch, `items.${index}`);
        }
        const lines = await this.correctLines(tx, tenantId, bill.items, corrected.items, batchIds);

        const { grandTotal } = corrected.header;
        const totalDifference = grandTotal.minus(bill.grandTotal);
        const total = (field: "costDifference" | "stockAdjustment") =>
          sum(lines.flatMap(({ change }) => (change ? [change[field]] : [])));
        const correction = await tx.purchaseCorrection.create({
          data: {
            tenantId,
            purchaseId: id,
            revision: revision + 1,
            purchaseNumber: bill.purchaseNumber!,
            billDate: invoiceDate,
            modifiedBillDate: toDate(date),
            reason,
            before: json(versionOf(bill, bill.items)),
            after: json(versionOf(corrected.header, corrected.items)),
            totalDifference,
            costDifference: total("costDifference"),
            stockAdjustment: total("stockAdjustment"),
            createdById: userId,
          },
          select: { id: true },
        });
        await refuseSameInvoice(
          tx.purchase.update({
            where: { id, tenantId },
            data: {
              ...corrected.header,
              revision: revision + 1,
              modifiedBillDate: toDate(date),
              outstandingAmount: grandTotal,
              paymentStatus: grandTotal.isZero() ? "PAID" : "UNPAID",
              updatedById: userId,
            },
            select: { id: true },
          }),
        );
        await this.saveCorrectedItems(tx, tenantId, id, lines, bill.removedItemIds.length);
        await this.postCorrectedStock(tx, scope, { purchaseId: id, correctionId: correction.id, date, reason, lines });
        await this.supplierLedger.postCorrection(tx, scope, {
          supplierId,
          purchaseCorrectionId: correction.id,
          date,
          difference: totalDifference,
          description: `Correction of creditor invoice ${corrected.header.supplierInvoiceNumber}`,
        });
        await this.record(tx, id, "amend", { before, after: { ...after, reason, revision: revision + 1 } });
        return id;
      });
      return this.saved(tx, tenantId, id);
    });
  }

  /**
   * Finds what becomes of each line. A line stays the same one if it has the same product and batch. Of several such
   * lines, those with the same quantity and amount belong together, so that their order does not matter. Any other
   * line is added, or taken off the bill.
   */
  private async correctLines(
    tx: TenantClient,
    tenantId: string,
    before: readonly ConfirmedItem[],
    after: Prepared["items"],
    batchIds: readonly (string | null)[],
  ): Promise<CorrectedLine[]> {
    const goods = (productId: string, batchId: string | null) => `${productId}/${batchId ?? ""}`;
    const remaining = await this.stock.remainingOfPurchase(
      tx,
      tenantId,
      before.map(({ id }) => id),
    );
    const returned = await this.stock.returnedSinceCorrection(
      tx,
      tenantId,
      before.map(({ id }) => id),
    );
    const unmatched = [...before];
    const matched = after.map((): ConfirmedItem | undefined => undefined);
    // The closest first: the same quantity and amount, then the same quantity, then only the same goods.
    for (const closeness of [2, 1, 0]) {
      for (const [index, item] of after.entries()) {
        if (matched[index]) continue;
        const wanted = goods(item.productId, batchIds[index] ?? null);
        const same = unmatched.findIndex(
          (old) =>
            goods(old.productId, old.batchId) === wanted &&
            (closeness < 1 || old.quantity.equals(item.quantity)) &&
            (closeness < 2 || old.taxableAmount.equals(item.taxableAmount)),
        );
        if (same >= 0) matched[index] = unmatched.splice(same, 1)[0];
      }
    }
    /** What returned goods of the line lack, for no more of them than had left and are in stock. */
    const shortfall = (id: string): Decimal => {
      const back = returned.get(id);
      if (!back) return ZERO;
      const counted = [back.gone, remaining.get(id)!].reduce(
        (least, other) => (other.lessThan(least) ? other : least),
        back.quantity,
      );
      return exact(back.value).times(counted).dividedBy(back.quantity);
    };
    const lines = after.map((item, index): CorrectedLine => {
      const batchId = batchIds[index] ?? null;
      const old = matched[index];
      // A line that stays as it is takes nothing, even if returned goods lack something.
      const isChanged =
        old !== undefined && !(old.quantity.equals(item.quantity) && old.taxableAmount.equals(item.taxableAmount));
      const change = correctLine(old, item, old ? remaining.get(old.id)! : ZERO, isChanged ? shortfall(old.id) : ZERO);
      if (!change) throw goodsUsed(`items.${index}.quantity`, old!.quantity.minus(remaining.get(old!.id)!));
      return { id: old?.id ?? randomUUID(), isNew: !old, productId: item.productId, batchId, item, change };
    });
    for (const { id, productId, batchId, quantity, taxableAmount } of unmatched) {
      const change = correctLine({ quantity, taxableAmount }, undefined, remaining.get(id)!);
      if (!change) throw goodsUsed("items", quantity.minus(remaining.get(id)!));
      lines.push({ id, isNew: false, productId, batchId, change });
    }
    return lines.map(({ change, ...line }) => ({ ...line, change: change && hasChanged(change) ? change : undefined }));
  }

  /** The lines of a corrected bill, in their new order. Those that are taken off stay behind them, without goods. */
  private async saveCorrectedItems(
    tx: TenantClient,
    tenantId: string,
    purchaseId: string,
    lines: readonly CorrectedLine[],
    removedBefore: number,
  ): Promise<void> {
    // Out of the way, because two lines never have the same number.
    await tx.purchaseItem.updateMany({
      where: { tenantId, purchaseId, quantity: { gt: 0 } },
      data: { lineNumber: { increment: 2 * REMOVED_LINES } },
    });
    let removed = removedBefore;
    for (const [index, { id, isNew, batchId, item }] of lines.entries()) {
      if (!item) {
        const lineNumber = REMOVED_LINES + ++removed;
        await tx.purchaseItem.update({
          where: { id, tenantId },
          data: { ...NO_GOODS, lineNumber },
          select: { id: true },
        });
      } else if (isNew) {
        const data = { ...item, id, tenantId, purchaseId, batchId, lineNumber: index + 1 };
        await tx.purchaseItem.create({ data, select: { id: true } });
      } else {
        const data = { ...item, lineNumber: index + 1 };
        await tx.purchaseItem.update({ where: { id, tenantId }, data, select: { id: true } });
      }
    }
  }

  private async postCorrectedStock(
    tx: TenantClient,
    scope: TenantScope,
    correction: {
      purchaseId: string;
      correctionId: string;
      date: BusinessDate;
      reason: string;
      lines: CorrectedLine[];
    },
  ): Promise<void> {
    const { purchaseId, correctionId, date, reason, lines } = correction;
    const changed = lines.flatMap(({ id, productId, batchId, change }, index) =>
      change ? [{ lineId: randomUUID(), purchaseItemId: id, productId, batchId, index, change }] : [],
    );
    await tx.purchaseCorrectionLine.createMany({
      data: changed.map(({ lineId, purchaseItemId, productId, batchId, change }) => ({
        id: lineId,
        tenantId: scope.tenantId,
        correctionId,
        purchaseItemId,
        productId,
        batchId,
        previousQuantity: change.previousQuantity,
        newQuantity: change.newQuantity,
        previousUnitCost: change.previousUnitCost,
        newUnitCost: change.newUnitCost,
        remainingQuantity: change.remainingQuantity,
        costDifference: change.costDifference,
        stockAdjustment: change.stockAdjustment,
      })),
    });
    const entries = changed
      .map(({ lineId, productId, batchId, index, change }) => ({
        source: { movementType: "PURCHASE_CORRECTION" as const, purchaseCorrectionLineId: lineId },
        productId,
        batchId,
        quantity: change.newQuantity.minus(change.previousQuantity),
        unitCost: change.newUnitCost,
        correctedValue: change.stockValue,
        reason,
        field: `items.${index}`,
      }))
      // Goods that have all left change nothing in the stock.
      .filter(({ quantity, correctedValue }) => !quantity.isZero() || !correctedValue.isZero())
      // What adds value comes first, so that goods which only move to another line or batch never seem to be missing.
      .sort((one, other) => other.correctedValue.comparedTo(one.correctedValue));
    if (entries.length > 0) {
      await this.stock.post(tx, scope, { date, document: { type: "purchase", id: purchaseId }, entries });
    }
  }

  /** Every correction of a bill with both versions, the latest first. */
  async corrections(id: string): Promise<PurchaseCorrectionView[]> {
    const visible = mayViewCost();
    return this.database.run(async (tx, { tenantId }) => {
      const bill = await tx.purchase.findFirst({
        where: { tenantId, id },
        select: { corrections: { select: correctionFields(visible), orderBy: { revision: "desc" } } },
      });
      if (!bill) throw notFound();
      return bill.corrections.map(({ billDate, modifiedBillDate, ledgerEntry, lines, ...correction }) => ({
        ...correction,
        billDate: fromDate(billDate),
        modifiedBillDate: fromDate(modifiedBillDate),
        ledgerEntryId: ledgerEntry?.id ?? null,
        lines: lines.map(({ purchaseItem, stockMovement, ...line }) => ({
          ...line,
          ...purchaseItem,
          stockMovementId: stockMovement?.id ?? null,
        })),
      }));
    });
  }

  async update(id: string, request: UpdatePurchaseBillDto): Promise<SavedPurchaseBill> {
    return this.database.post(async (tx, { tenantId, userId }) => {
      const settings = await this.tenants.documentSettings(tx, { lock: true });
      const draft = await this.lockDraft(tx, tenantId, id);
      if (!isEditWindowOpen(draft, settings.timezone)) throw windowClosed();
      const bill = await this.prepare(tx, tenantId, settings, { ...asRequest(draft), ...given(request) }, "document");
      const [before, after] = differences(snapshot(draft), snapshot(bill));
      if (Object.keys(after).length > 0) {
        const itemIds = await this.removeItems(tx, tenantId, id);
        await tx.purchase.update({
          where: { id, tenantId },
          data: { ...bill.header, updatedById: userId },
          select: { id: true },
        });
        await this.saveItems(tx, tenantId, id, bill.items, itemIds);
        await this.record(tx, id, "update", { before, after });
      }
      return this.saved(tx, tenantId, id);
    });
  }

  async delete(id: string): Promise<void> {
    await this.database.post(async (tx, { tenantId }) => {
      const draft = await this.lockDraft(tx, tenantId, id);
      await this.record(tx, id, "delete-draft", { before: snapshot(draft) });
      await tx.purchase.delete({ where: { id, tenantId }, select: { id: true } });
    });
  }

  /**
   * Brings the goods into stock. The status, number, batches, stock, supplier ledger and audit records are
   * saved together, or nothing is.
   */
  async confirm(id: string, key: string | undefined): Promise<PurchaseBillDetails> {
    return this.database.post(async (tx, scope) => {
      await this.idempotency.once(tx, scope, key, "purchase.confirm", { id }, async () => {
        await this.postDraft(tx, scope, id);
        return id;
      });
      return this.find(tx, scope.tenantId, id);
    });
  }

  /** Locks in the fixed order of transaction-architecture.md. */
  private async postDraft(tx: TenantClient, scope: TenantScope, id: string): Promise<void> {
    const { tenantId, userId } = scope;
    const settings = await this.tenants.documentSettings(tx, { lock: true });
    const draft = await this.lockDraft(tx, tenantId, id);
    const date = fromDate(draft.purchaseDate);
    const year = await this.dates.yearForPosting(tx, tenantId, settings.timezone, "purchaseDate", date);

    // Everything is checked and calculated again, because the supplier, the products or the state of the
    // business may have changed since the draft was saved. Nobody has seen another result yet.
    const bill = await this.prepare(tx, tenantId, settings, asRequest(draft), "stock");
    if (Object.keys(differences(snapshot(draft), snapshot(bill))[1]).length > 0) {
      throw new ConflictException({
        code: "PURCHASE_BILL_OUTDATED",
        message: "The tax of this bill has changed since it was saved. Save it again and check the total",
      });
    }

    const batchIds: (string | null)[] = [];
    for (const [index, { productId, batchNumber, expiryDate, mrp }] of bill.items.entries()) {
      const details = { productId, expiryDate: expiryDate && fromDate(expiryDate), mrp: mrp?.toFixed() };
      batchIds.push(
        batchNumber === null
          ? null
          : await this.batches.receive(tx, scope, { ...details, batchNumber }, `items.${index}`),
      );
    }
    const items = bill.items.map((item, index) => ({ ...item, batchId: batchIds[index] ?? null }));
    const itemIds = await this.saveItems(tx, tenantId, id, items, await this.removeItems(tx, tenantId, id));

    await this.stock.post(tx, scope, {
      date,
      document: { type: "purchase", id },
      entries: items.map(({ productId, batchId, quantity, taxableAmount }, index) => ({
        source: { movementType: "PURCHASE", purchaseItemId: itemIds[index]! },
        productId,
        batchId,
        quantity,
        unitCost: unitCostOf({ quantity, taxableAmount }),
        field: `items.${index}`,
      })),
    });

    const { grandTotal } = bill.header;
    const { supplierId, supplierInvoiceNumber } = draft;
    await this.supplierLedger.post(tx, scope, {
      supplierId,
      date,
      source: { purchaseId: id },
      amount: grandTotal,
      description: `Creditor invoice ${supplierInvoiceNumber}`,
    });
    const purchaseNumber = await this.numbers.next(tx, tenantId, "PURCHASE", year);
    await refuseSameInvoice(
      tx.purchase.update({
        where: { id, tenantId },
        data: {
          ...bill.header,
          status: "CONFIRMED",
          purchaseNumber,
          financialYearId: year.id,
          outstandingAmount: grandTotal,
          paymentStatus: grandTotal.isZero() ? "PAID" : "UNPAID",
          confirmedAt: new Date(),
          confirmedById: userId,
          updatedById: userId,
        },
        select: { id: true },
      }),
    );
    await this.record(tx, id, "confirm", {
      before: { status: "DRAFT" },
      after: { status: "CONFIRMED", purchaseNumber, grandTotal: grandTotal.toFixed() },
    });
  }

  /** Checks a bill against its supplier and products, which it locks, and calculates every amount. */
  private async prepare(
    tx: TenantClient,
    tenantId: string,
    { stateCode, timezone }: DocumentSettings,
    request: CreatePurchaseBillDto,
    purpose: "document" | "stock",
  ) {
    const { supplierId, supplierInvoiceNumber, invoiceDate, purchaseDate, notes = null } = request;
    this.dates.assertNotInFuture(timezone, { invoiceDate, purchaseDate });
    if (stateCode === null) {
      const message = "Enter the state of the business first. It decides which GST applies";
      throw new ConflictException({ code: "BUSINESS_STATE_REQUIRED", message });
    }
    const supplier = await this.suppliers.findActive(tx, tenantId, supplierId);
    if (!supplier) {
      throw invalid("SUPPLIER_NOT_AVAILABLE", "supplierId", "The business has no such active creditor");
    }
    const ids = request.items.map(({ productId }) => productId);
    const products = await this.products.lock(tx, tenantId, ids, purpose);
    const details = request.items.map((item, index) => {
      const product = products.get(item.productId);
      const field = `items.${index}`;
      if (product?.status !== "ACTIVE") {
        throw invalid("PRODUCT_NOT_AVAILABLE", `${field}.productId`, "The business has no such active product");
      }
      assertItem(item, product, purchaseDate, field);
      const gstRate = item.gstRate ?? (supplier.gstin === null ? undefined : product.gstRate);
      if (gstRate === undefined) {
        const message = "The creditor has no GSTIN, so enter the GST rate on the invoice, or 0 if there is none";
        throw invalid("GST_RATE_REQUIRED", `${field}.gstRate`, message);
      }
      return {
        productId: product.id,
        productName: product.name,
        productCode: product.productCode,
        hsnCode: product.hsnCode,
        unitSymbol: product.unitSymbol,
        batchNumber: item.batchNumber ?? null,
        expiryDate: item.expiryDate ? toDate(item.expiryDate) : null,
        mrp: item.mrp ? exact(item.mrp) : null,
        quantity: exact(item.quantity),
        unitPrice: exact(item.unitPrice),
        lineDiscountAmount: exact(item.discountAmount ?? 0),
        gstRate: exact(gstRate),
      };
    });

    const supplyType = supplier.stateCode === stateCode ? "INTRA_STATE" : "INTER_STATE";
    const { lines, totals } = calculatePurchase(
      supplyType,
      details,
      exact(request.invoiceDiscountAmount ?? 0),
      exact(request.roundOff ?? 0),
    );
    return {
      header: {
        supplierId,
        supplierInvoiceNumber,
        invoiceDate: toDate(invoiceDate),
        purchaseDate: toDate(purchaseDate),
        supplierName: supplier.name,
        supplierGstin: supplier.gstin,
        supplierStateCode: supplier.stateCode,
        supplierAddress: supplier.address,
        supplyType,
        notes,
        ...totals,
      } as const,
      items: details.map((item, index) => ({ ...item, ...lines[index]! })),
    };
  }

  /** @param ids Of the lines replaced, which keep them as far as there are as many. */
  private async saveItems(
    tx: TenantClient,
    tenantId: string,
    purchaseId: string,
    items: (Prepared["items"][number] & { batchId?: string | null })[],
    ids: string[],
  ): Promise<string[]> {
    const saved = await tx.purchaseItem.createManyAndReturn({
      data: items.map((item, index) => ({ ...item, id: ids[index], tenantId, purchaseId, lineNumber: index + 1 })),
      select: { id: true, lineNumber: true },
    });
    return saved.sort((a, b) => a.lineNumber - b.lineNumber).map(({ id }) => id);
  }

  private async removeItems(tx: TenantClient, tenantId: string, purchaseId: string): Promise<string[]> {
    const where = { tenantId, purchaseId };
    const items = await tx.purchaseItem.findMany({ where, select: { id: true }, orderBy: { lineNumber: "asc" } });
    await tx.purchaseItem.deleteMany({ where });
    return items.map(({ id }) => id);
  }

  private async find(tx: TenantClient, tenantId: string, id: string): Promise<PurchaseBillDetails> {
    const visible = mayViewCost();
    const row = await tx.purchase.findFirst({
      where: { tenantId, id },
      select: {
        ...BILL,
        ...billAmounts(visible),
        ...EDITING,
        supplierAddress: true,
        items: {
          // Without those that a correction took off.
          where: { quantity: { gt: 0 } },
          select: { ...ITEM, ...itemAmounts(visible) },
          orderBy: { lineNumber: "asc" },
        },
      },
    });
    if (!row) throw notFound();
    const { items, supplierAddress, returns, grandTotal, ...bill } = row;
    const { timezone } = await this.tenants.documentSettings(tx, { lock: false });
    const editing = { ...bill, returns, grandTotal };
    return {
      ...viewBill(bill),
      ...(visible && { grandTotal }),
      supplierAddress,
      editableUntil: editableUntil(editing, timezone),
      editBlockedBy: editBlock(editing, timezone),
      items: items.map(({ expiryDate, ...item }) => ({ ...item, expiryDate: expiryDate && fromDate(expiryDate) })),
    };
  }

  /** A confirmed bill that may be corrected now. Its values stay as they are until the transaction ends. */
  private async lockForAmendment(tx: TenantClient, tenantId: string, id: string, { timezone }: DocumentSettings) {
    await tx.$queryRaw`SELECT 1 FROM purchases WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR UPDATE`;
    const row = await tx.purchase.findFirst({
      where: { tenantId, id },
      select: {
        ...VERSION,
        ...EDITING,
        ...COPIED_FROM_SUPPLIER,
        supplierId: true,
        items: { select: CONFIRMED_ITEM, orderBy: { lineNumber: "asc" } },
        revision: true,
        purchaseNumber: true,
        financialYearId: true,
      },
    });
    if (!row) throw notFound();
    if (row.status !== "CONFIRMED") {
      const message = "Only a confirmed purchase bill is corrected in this way";
      throw new ConflictException({ code: "PURCHASE_BILL_NOT_CONFIRMED", message });
    }
    const block = editBlock(row, timezone);
    if (block === "WINDOW_CLOSED") throw windowClosed();
    if (block === "RETURNS") {
      const message = "Goods of this bill were returned, so it cannot be edited. Delete the return if it is a draft";
      throw new ConflictException({ code: "PURCHASE_HAS_RETURNS", message });
    }
    if (block === "PAYMENTS") {
      const message = "Payments or credits are allocated to this bill. Release them first, and allocate them again";
      throw new ConflictException({ code: "PURCHASE_HAS_PAYMENTS", message });
    }
    const { items, ...bill } = row;
    return {
      ...bill,
      items: items.filter(({ quantity }) => !quantity.isZero()),
      removedItemIds: items.filter(({ quantity }) => quantity.isZero()).map((item) => item.id),
    };
  }

  private async lockDraft(
    tx: TenantClient,
    tenantId: string,
    id: string,
  ): Promise<Values & Pick<Editing, "createdAt">> {
    await tx.$queryRaw`SELECT 1 FROM purchases WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR UPDATE`;
    const row = await tx.purchase.findFirst({
      where: { tenantId, id },
      select: { ...VALUES, status: true, createdAt: true },
    });
    if (!row) throw notFound();
    const { status, ...values } = row;
    if (status !== "DRAFT") {
      throw new ConflictException({
        code: "PURCHASE_BILL_NOT_DRAFT",
        message: "The purchase bill is no longer a draft, so it cannot be changed or confirmed",
      });
    }
    return values;
  }

  /** The draft with what may be wrong with it, which does not prevent saving. */
  private async saved(tx: TenantClient, tenantId: string, id: string): Promise<SavedPurchaseBill> {
    const bill = await this.find(tx, tenantId, id);
    const warnings: FieldError[] = [];
    const [same] = await tx.$queryRaw<{ status: string }[]>`
      SELECT status::text FROM purchases
      WHERE tenant_id = ${tenantId}::uuid AND supplier_id = ${bill.supplierId}::uuid AND id <> ${id}::uuid
        AND lower(btrim(supplier_invoice_number)) = lower(btrim(${bill.supplierInvoiceNumber}))
        AND status <> 'CANCELLED' LIMIT 1`;
    if (same) {
      const message = "Another purchase bill of this creditor has this invoice number";
      warnings.push({ field: "supplierInvoiceNumber", message });
    }
    if (bill.supplierGstin === null && bill.items.some(({ gstRate }) => !gstRate.isZero())) {
      warnings.push({ field: "supplierId", message: "The bill has GST, but the creditor has no GSTIN" });
    }
    for (const [index, { batchNumber, expiryDate }] of bill.items.entries()) {
      if (batchNumber === null || expiryDate !== null) continue;
      const message = "Without an expiry date, this batch is never reported as expired";
      warnings.push({ field: `items.${index}.expiryDate`, message });
    }
    return { bill, warnings };
  }

  private async record(
    tx: TenantClient,
    entityId: string,
    action: string,
    { before, after }: { before?: object; after?: object },
  ): Promise<void> {
    await this.audit.record(tx, {
      action: `purchase.${action}`,
      entityType: "purchase",
      entityId,
      before: before && json(before),
      after: after && json(after),
    });
  }
}

/** What a line must have for its product. */
function assertItem(item: PurchaseItemDto, product: LockedProduct, purchaseDate: BusinessDate, field: string): void {
  if (exact(item.quantity).decimalPlaces() > product.decimalPlaces) {
    const message = `A quantity in ${product.unitSymbol} can have at most ${product.decimalPlaces} decimals`;
    throw invalid("QUANTITY_TOO_PRECISE", `${field}.quantity`, message);
  }
  if (!product.trackBatches) {
    if (!item.batchNumber && !item.expiryDate) return;
    const name = item.batchNumber ? "batchNumber" : "expiryDate";
    throw invalid("BATCH_NOT_TRACKED", `${field}.${name}`, "The product has no batch tracking");
  }
  if (!item.batchNumber) {
    const message = "The product has batch tracking, so a batch number is required";
    throw invalid("BATCH_REQUIRED", `${field}.batchNumber`, message);
  }
  if (item.expiryDate && item.expiryDate < purchaseDate) {
    throw invalid("BATCH_EXPIRED", `${field}.expiryDate`, "The batch had expired when it was purchased");
  }
}

/** A saved draft in the form of a request, to be checked and calculated like a new one. */
const asRequest = ({
  invoiceDate,
  purchaseDate,
  notes,
  items,
  ...bill
}: Omit<Values, "supplyType" | "grandTotal">): CreatePurchaseBillDto => ({
  supplierId: bill.supplierId,
  supplierInvoiceNumber: bill.supplierInvoiceNumber,
  invoiceDate: fromDate(invoiceDate),
  purchaseDate: fromDate(purchaseDate),
  invoiceDiscountAmount: bill.invoiceDiscountAmount.toFixed(),
  roundOff: bill.roundOff.toFixed(),
  notes,
  items: items.map((item) => ({
    productId: item.productId,
    quantity: item.quantity.toFixed(),
    unitPrice: item.unitPrice.toFixed(),
    discountAmount: item.lineDiscountAmount.toFixed(),
    gstRate: item.gstRate.toFixed(),
    batchNumber: item.batchNumber,
    expiryDate: item.expiryDate && fromDate(item.expiryDate),
    mrp: item.mrp?.toFixed(),
  })),
});

/** What the audit log keeps of a draft, and what decides whether it has changed. */
function snapshot(bill: Values | Prepared) {
  const { header, items } = "header" in bill ? bill : { header: bill, items: bill.items };
  return {
    ...asRequest({ ...header, items }),
    supplyType: header.supplyType,
    grandTotal: header.grandTotal.toFixed(),
  };
}
type Snapshot = ReturnType<typeof snapshot>;

/** The fields that differ, before and after. The lines count as one field. */
function differences(before: Snapshot, after: Snapshot): [Partial<Snapshot>, Partial<Snapshot>] {
  const fields = (Object.keys(after) as (keyof Snapshot)[]).filter(
    (field) => JSON.stringify(before[field]) !== JSON.stringify(after[field]),
  );
  const pick = (values: Snapshot) => Object.fromEntries(fields.map((field) => [field, values[field]]));
  return [pick(before), pick(after)];
}

/** For comparison: the details that a bill has copied. */
const copiedDetails = (
  bill: Prisma.PurchaseGetPayload<{ select: typeof COPIED_FROM_SUPPLIER }>,
  items: readonly Prisma.PurchaseItemGetPayload<{ select: typeof COPIED_FROM_PRODUCT }>[],
): string =>
  JSON.stringify([
    ...[bill.supplierName, bill.supplierGstin, bill.supplierStateCode, bill.supplierAddress],
    ...items.map(({ productName, productCode, hsnCode, unitSymbol }) => [
      productName,
      productCode,
      hsnCode,
      unitSymbol,
    ]),
  ]);

/** Everything on a bill, as the history keeps it. Also takes what {@link PurchaseBillsService} is about to save. */
function versionOf(
  bill: Prisma.PurchaseGetPayload<{ select: typeof VERSION & typeof COPIED_FROM_SUPPLIER }>,
  items: readonly Prisma.PurchaseItemGetPayload<{ select: typeof VERSION_ITEM }>[],
): object {
  const pick = (values: object, fields: object) =>
    Object.fromEntries(Object.keys(fields).map((field) => [field, (values as Record<string, unknown>)[field]]));
  const day = (date: Date | null) => date && fromDate(date);
  return {
    ...pick(bill, { ...VERSION, ...COPIED_FROM_SUPPLIER }),
    invoiceDate: day(bill.invoiceDate),
    purchaseDate: day(bill.purchaseDate),
    items: items.map((item) => ({ ...pick(item, VERSION_ITEM), expiryDate: day(item.expiryDate) })),
  };
}

const hasChanged = ({ previousQuantity, newQuantity, costDifference, stockValue }: LineCorrection): boolean =>
  !previousQuantity.equals(newQuantity) || !costDifference.isZero() || !stockValue.isZero();

const json = (values: object) => JSON.parse(JSON.stringify(values)) as Prisma.InputJsonObject;

const given = (request: UpdatePurchaseBillDto) =>
  Object.fromEntries(Object.entries(request).filter(([, value]) => value !== undefined)) as UpdatePurchaseBillDto;

const viewBill = <Row extends { invoiceDate: Date; purchaseDate: Date; modifiedBillDate: Date | null }>({
  invoiceDate,
  purchaseDate,
  modifiedBillDate,
  ...bill
}: Row) => ({
  ...bill,
  invoiceDate: fromDate(invoiceDate),
  purchaseDate: fromDate(purchaseDate),
  modifiedBillDate: modifiedBillDate && fromDate(modifiedBillDate),
});

/** The unique index decides, because two bills can be confirmed at once (BR-04). */
async function refuseSameInvoice(confirming: Promise<unknown>): Promise<void> {
  try {
    await confirming;
  } catch (error) {
    if (violatedIndex(error) !== "purchases_supplier_invoice_confirmed_key") throw error;
    const message = "This invoice of the creditor is already confirmed in this financial year";
    throw conflict("SUPPLIER_INVOICE_EXISTS", "supplierInvoiceNumber", message);
  }
}

/** A bill of nothing counts as paid from the start, so only what is paid of a bill with an amount is in the way. */
function editBlock(bill: Editing, timezone: string): EditBlock | null {
  if (bill.status === "CANCELLED") return "CANCELLED";
  if (!isEditWindowOpen(bill, timezone)) return "WINDOW_CLOSED";
  if (bill.status === "DRAFT") return null;
  if (bill.returns.length > 0) return "RETURNS";
  return bill.paymentStatus !== "UNPAID" && !bill.grandTotal.isZero() ? "PAYMENTS" : null;
}

const goodsUsed = (field: string, used: Decimal) =>
  new ConflictException({
    code: "PURCHASE_GOODS_USED",
    message:
      "Goods of this bill have already been sold or used. " +
      "Keep at least their quantity, in the same batch, or use a purchase return",
    errors: [{ field, message: `${used.toFixed()} have already been sold or used` }],
  });

const windowClosed = () =>
  new ConflictException({
    code: "PURCHASE_EDIT_WINDOW_CLOSED",
    message: `A purchase bill can be edited for ${EDIT_DAYS} days after it was entered. That time is over`,
  });

const notFound = () => new NotFoundException({ code: "PURCHASE_BILL_NOT_FOUND", message: "Purchase bill not found" });
