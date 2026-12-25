import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { type BusinessDate, fromDate, toDate } from "../../common/business-date.ts";
import { type Decimal, exact, toUnitCost } from "../../common/decimal.ts";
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
  CreatePurchaseBillDto,
  ListPurchaseBillsDto,
  PurchaseItemDto,
  UpdatePurchaseBillDto,
} from "./dto/purchase-bill.dto.ts";
import { calculatePurchase } from "./purchase-calculation.ts";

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
export type PurchaseBill = Dated<Prisma.PurchaseGetPayload<{ select: typeof BILL }>, "invoiceDate" | "purchaseDate"> &
  BillAmounts;
export type PurchaseBillDetails = PurchaseBill & {
  supplierAddress: string | null;
  items: (Omit<ItemRow, "expiryDate"> & { expiryDate: BusinessDate | null })[];
};

export interface SavedPurchaseBill {
  bill: PurchaseBillDetails;
  warnings: FieldError[];
}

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

/** Purchase bills and the stock they bring. Only drafts can be changed; a confirmed bill is corrected with a return. */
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
        ...(productId && { items: { some: { productId } } }),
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

  async update(id: string, request: UpdatePurchaseBillDto): Promise<SavedPurchaseBill> {
    return this.database.post(async (tx, { tenantId, userId }) => {
      const settings = await this.tenants.documentSettings(tx, { lock: true });
      const draft = await this.lockDraft(tx, tenantId, id);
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
        // After discounts and without GST. The round-off is no cost of the goods (OQ-13).
        unitCost: toUnitCost(exact(taxableAmount).dividedBy(quantity)),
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
      description: `Supplier invoice ${supplierInvoiceNumber}`,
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
      throw invalid("SUPPLIER_NOT_AVAILABLE", "supplierId", "The business has no such active supplier");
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
        const message = "The supplier has no GSTIN, so enter the GST rate on the invoice, or 0 if there is none";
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
        supplierAddress: true,
        items: { select: { ...ITEM, ...itemAmounts(visible) }, orderBy: { lineNumber: "asc" } },
      },
    });
    if (!row) throw notFound();
    const { items, supplierAddress, ...bill } = row;
    return {
      ...viewBill(bill),
      supplierAddress,
      items: items.map(({ expiryDate, ...item }) => ({ ...item, expiryDate: expiryDate && fromDate(expiryDate) })),
    };
  }

  private async lockDraft(tx: TenantClient, tenantId: string, id: string): Promise<Values> {
    await tx.$queryRaw`SELECT 1 FROM purchases WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR UPDATE`;
    const row = await tx.purchase.findFirst({ where: { tenantId, id }, select: { ...VALUES, status: true } });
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
      const message = "Another purchase bill of this supplier has this invoice number";
      warnings.push({ field: "supplierInvoiceNumber", message });
    }
    if (bill.supplierGstin === null && bill.items.some(({ gstRate }) => !gstRate.isZero())) {
      warnings.push({ field: "supplierId", message: "The bill has GST, but the supplier has no GSTIN" });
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
const asRequest = ({ invoiceDate, purchaseDate, notes, items, ...bill }: Values): CreatePurchaseBillDto => ({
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

const json = (values: object) => JSON.parse(JSON.stringify(values)) as Prisma.InputJsonObject;

const given = (request: UpdatePurchaseBillDto) =>
  Object.fromEntries(Object.entries(request).filter(([, value]) => value !== undefined)) as UpdatePurchaseBillDto;

const viewBill = <Row extends { invoiceDate: Date; purchaseDate: Date }>({
  invoiceDate,
  purchaseDate,
  ...bill
}: Row) => ({ ...bill, invoiceDate: fromDate(invoiceDate), purchaseDate: fromDate(purchaseDate) });

/** The unique index decides, because two bills can be confirmed at once (BR-04). */
async function refuseSameInvoice(confirming: Promise<unknown>): Promise<void> {
  try {
    await confirming;
  } catch (error) {
    if (violatedIndex(error) !== "purchases_supplier_invoice_confirmed_key") throw error;
    const message = "This invoice of the supplier is already confirmed in this financial year";
    throw conflict("SUPPLIER_INVOICE_EXISTS", "supplierInvoiceNumber", message);
  }
}

const notFound = () => new NotFoundException({ code: "PURCHASE_BILL_NOT_FOUND", message: "Purchase bill not found" });
