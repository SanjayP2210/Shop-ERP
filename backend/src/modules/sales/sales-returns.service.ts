import { Injectable, NotFoundException } from "@nestjs/common";
import { type BusinessDate, fromDate, toDate, today } from "../../common/business-date.ts";
import { type Decimal, ZERO, exact, sum } from "../../common/decimal.ts";
import { type TaxAmounts, calculateReturn } from "../../common/document-calculation.ts";
import { conflict, invalid } from "../../common/errors.ts";
import { type TenantClient, TenantDatabase, type TenantScope } from "../../database/tenant-database.ts";
import { containsText } from "../../database/text-filter.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import type { PaymentStatus } from "../../generated/prisma/enums.ts";
import { CustomerLedgerService } from "../accounting/index.ts";
import { AuditService } from "../audit/index.ts";
import { ProductLookupService } from "../catalog/index.ts";
import { StockLedgerService } from "../inventory/index.ts";
import { DocumentDatesService, DocumentNumbersService, IdempotencyService } from "../settings/index.ts";
import { TenantsService } from "../tenants/index.ts";
import { type LineEvent, dispatchableQuantity, isContradictory } from "./dispatch-status.ts";
import {
  assertQuantityFits,
  given,
  json,
  lineEvents,
  lockSaleRow,
  noLongerDispatchable,
  notDraft,
  saleNotAvailable,
} from "./documents.ts";
import type { CreateSalesReturnDto, ListSalesReturnsDto, UpdateSalesReturnDto } from "./dto/sales-return.dto.ts";
import { returnRoundOff } from "./return-round-off.ts";

const RETURN = {
  id: true,
  returnNumber: true,
  returnDate: true,
  status: true,
  reason: true,
  notes: true,
  saleId: true,
  sale: { select: { invoiceNumber: true, invoiceDate: true, customerName: true, customerGstin: true } },
  customerId: true,
  supplyType: true,
  taxableAmount: true,
  cgstAmount: true,
  sgstAmount: true,
  igstAmount: true,
  totalTax: true,
  roundOff: true,
  grandTotal: true,
  appliedAmount: true,
  allocatedAmount: true,
  financialYear: { select: { id: true, name: true } },
  confirmedAt: true,
  confirmedById: true,
  createdAt: true,
  createdById: true,
  updatedAt: true,
  updatedById: true,
} satisfies Prisma.SalesReturnSelect;

const ITEM = {
  id: true,
  saleItemId: true,
  quantity: true,
  disposition: true,
  taxableAmount: true,
  cgstAmount: true,
  sgstAmount: true,
  igstAmount: true,
  lineTotal: true,
  saleItem: {
    select: {
      lineNumber: true,
      productId: true,
      productCode: true,
      productName: true,
      hsnCode: true,
      unitSymbol: true,
      batchId: true,
      batchNumber: true,
      quantity: true,
      unitPrice: true,
      gstRate: true,
    },
  },
} satisfies Prisma.SalesReturnItemSelect;

const VALUES = {
  saleId: true,
  returnDate: true,
  reason: true,
  notes: true,
  createdAt: true,
  items: {
    select: { saleItemId: true, quantity: true, disposition: true },
    orderBy: [{ saleItem: { lineNumber: "asc" } }, { disposition: "asc" }],
  },
} satisfies Prisma.SalesReturnSelect;
type Values = Prisma.SalesReturnGetPayload<{ select: typeof VALUES }>;

type ReturnRow = Prisma.SalesReturnGetPayload<{ select: typeof RETURN }>;
type ItemRow = Prisma.SalesReturnItemGetPayload<{ select: typeof ITEM }>;

/** A sales return is its credit note: `returnNumber` numbers it. */
export type SalesReturn = Omit<ReturnRow, "returnDate" | "sale"> & {
  returnDate: BusinessDate;
  sale: Omit<ReturnRow["sale"], "invoiceDate"> & { invoiceDate: BusinessDate };
  /** Of the credit, what stays with the customer after lowering the invoice and has not been used. */
  creditBalance: Decimal;
};
export type SalesReturnDetails = SalesReturn & {
  items: (Omit<ItemRow, "saleItem"> & Omit<ItemRow["saleItem"], "quantity"> & { invoiceQuantity: Decimal })[];
};

/** Goods taken back from a customer against one confirmed invoice. Only drafts can be changed. */
@Injectable()
export class SalesReturnsService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly tenants: TenantsService,
    private readonly products: ProductLookupService,
    private readonly dates: DocumentDatesService,
    private readonly numbers: DocumentNumbersService,
    private readonly idempotency: IdempotencyService,
    private readonly stock: StockLedgerService,
    private readonly customerLedger: CustomerLedgerService,
    private readonly audit: AuditService,
  ) {}

  async list(query: ListSalesReturnsDto): Promise<{ rows: SalesReturn[]; total: number }> {
    const { search, status, saleId, customerId, dateFrom, dateTo, sortBy, sortOrder } = query;
    return this.database.run(async (tx, { tenantId }) => {
      const where: Prisma.SalesReturnWhereInput = {
        tenantId,
        status,
        saleId,
        customerId,
        returnDate: { gte: dateFrom && toDate(dateFrom), lte: dateTo && toDate(dateTo) },
        ...(search && {
          OR: [
            { returnNumber: containsText(search) },
            { sale: { invoiceNumber: containsText(search) } },
            { sale: { customerName: containsText(search) } },
          ],
        }),
      };
      const rows = await tx.salesReturn.findMany({
        where,
        select: RETURN,
        orderBy: [{ [sortBy]: sortOrder }, { id: sortOrder }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      });
      return { rows: rows.map(view), total: await tx.salesReturn.count({ where }) };
    });
  }

  async get(id: string): Promise<SalesReturnDetails> {
    return this.database.run((tx, { tenantId }) => this.find(tx, tenantId, id));
  }

  async create(request: CreateSalesReturnDto, key: string | undefined): Promise<SalesReturnDetails> {
    return this.database.post(async (tx, scope) => {
      const { tenantId, userId } = scope;
      const id = await this.idempotency.once(tx, scope, key, "sales-return.create", request, async () => {
        const sale = await this.lockSale(tx, tenantId, request.saleId);
        const { header, items } = await this.prepare(tx, tenantId, sale, request, "document");
        const { id } = await tx.salesReturn.create({
          data: { ...header, tenantId, createdById: userId, updatedById: userId },
          select: { id: true },
        });
        await this.saveItems(tx, tenantId, sale.id, id, items);
        await this.record(tx, "sales-return.create", id, { after: snapshot(request) });
        return id;
      });
      return this.find(tx, tenantId, id);
    });
  }

  async update(id: string, request: UpdateSalesReturnDto): Promise<SalesReturnDetails> {
    return this.database.post(async (tx, { tenantId, userId }) => {
      const draft = asRequest(await this.lockDraft(tx, tenantId, id));
      const sale = await this.lockSale(tx, tenantId, draft.saleId);
      const changed = { ...draft, ...given(request) };
      const { header, items } = await this.prepare(tx, tenantId, sale, changed, "document");
      const before = snapshot(draft);
      const after = snapshot(changed);
      if (JSON.stringify(before) !== JSON.stringify(after)) {
        await tx.salesReturn.update({
          where: { id, tenantId },
          data: { ...header, updatedById: userId },
          select: { id: true },
        });
        await this.saveItems(tx, tenantId, sale.id, id, items);
        await this.record(tx, "sales-return.update", id, { before, after });
      }
      return this.find(tx, tenantId, id);
    });
  }

  async delete(id: string): Promise<void> {
    await this.database.post(async (tx, { tenantId }) => {
      const draft = await this.lockDraft(tx, tenantId, id);
      await this.record(tx, "sales-return.delete-draft", id, { before: snapshot(asRequest(draft)) });
      await tx.salesReturn.delete({ where: { id, tenantId }, select: { id: true } });
    });
  }

  /**
   * Takes the goods back and issues the credit note. The stock of sellable goods, the returned quantities,
   * what the customer owes and the audit records are saved together, or nothing is.
   */
  async confirm(id: string, key: string | undefined): Promise<SalesReturnDetails> {
    return this.database.post(async (tx, scope) => {
      await this.idempotency.once(tx, scope, key, "sales-return.confirm", { id }, async () => {
        await this.postDraft(tx, scope, id);
        return id;
      });
      return this.find(tx, scope.tenantId, id);
    });
  }

  /** Locks in the fixed order of transaction-architecture.md. */
  private async postDraft(tx: TenantClient, scope: TenantScope, id: string): Promise<void> {
    const { tenantId, userId } = scope;
    const { timezone } = await this.tenants.documentSettings(tx, { lock: true });
    const { createdAt: enteredAt, ...values } = await this.lockDraft(tx, tenantId, id);
    const draft = asRequest(values);
    const sale = await this.lockSale(tx, tenantId, draft.saleId);
    const year = await this.dates.yearForPosting(tx, tenantId, timezone, "returnDate", draft.returnDate);

    // Again, because another return of the same goods may have been confirmed since, or a batch expired.
    const { header, items, returned } = await this.prepare(tx, tenantId, sale, draft, "stock");
    const itemIds = await this.saveItems(tx, tenantId, sale.id, id, items);

    // Only sellable goods go back, into the batch they came from and at the cost they left with.
    const entries = items.flatMap(({ saleItemId, quantity, disposition }, index) => {
      if (disposition !== "SELLABLE") return [];
      const original = sale.items.get(saleItemId)!;
      return {
        source: { movementType: "SALES_RETURN" as const, salesReturnItemId: itemIds[index]! },
        productId: original.productId,
        batchId: original.batchId,
        quantity,
        unitCost: original.unitCost,
        reason: draft.reason,
        field: `items.${index}`,
      };
    });
    if (entries.length > 0) {
      await this.stock.post(tx, scope, {
        date: draft.returnDate,
        document: { type: "sales_return", id },
        entries,
      });
    }
    const confirmedAt = new Date();
    const document = { documentId: id, date: header.returnDate, enteredAt, confirmedAt };
    const lines = await this.addReturned(tx, tenantId, sale, document, returned);

    // The credit first lowers what is still owed for the invoice. The rest stays the customer's credit.
    const { grandTotal, customerId } = header;
    const owed = exact(sale.outstandingAmount);
    const appliedAmount = owed.lessThan(grandTotal) ? owed : grandTotal;
    const outstandingAmount = owed.minus(appliedAmount);
    const creditedAmount = exact(sale.creditedAmount).plus(appliedAmount);
    const paymentStatus: PaymentStatus = outstandingAmount.isZero()
      ? "PAID"
      : creditedAmount.plus(sale.paidAmount).isZero()
        ? "UNPAID"
        : "PARTIALLY_PAID";
    await tx.sale.update({
      where: { id: sale.id, tenantId },
      data: { creditedAmount, outstandingAmount, paymentStatus },
      select: { id: true },
    });

    const returnNumber = await this.numbers.next(tx, tenantId, "SALES_RETURN", year);
    await this.customerLedger.post(tx, scope, {
      customerId,
      date: draft.returnDate,
      source: { salesReturnId: id },
      amount: grandTotal,
      description: `Credit note ${returnNumber} for invoice ${sale.invoiceNumber}`,
    });
    await tx.salesReturn.update({
      where: { id, tenantId },
      data: {
        ...header,
        status: "CONFIRMED",
        returnNumber,
        financialYearId: year.id,
        appliedAmount,
        confirmedAt,
        confirmedById: userId,
        updatedById: userId,
      },
      select: { id: true },
    });
    await this.record(tx, "sales-return.confirm", id, {
      before: { status: "DRAFT" },
      after: { status: "CONFIRMED", returnNumber, noLongerDispatchable: noLongerDispatchable(lines) },
    });
    await this.record(tx, "credit-note.create", id, {
      after: {
        returnNumber,
        saleId: sale.id,
        customerId,
        grandTotal: grandTotal.toFixed(),
        appliedAmount: appliedAmount.toFixed(),
        customerCredit: exact(grandTotal).minus(appliedAmount).toFixed(),
      },
    });
  }

  /** Checks a return against its locked sale, and calculates what it credits. */
  private async prepare(
    tx: TenantClient,
    tenantId: string,
    sale: LockedSale,
    request: CreateSalesReturnDto,
    purpose: "document" | "stock",
  ) {
    const { returnDate, reason, notes = null } = request;
    const { timezone } = await this.tenants.documentSettings(tx, { lock: false });
    this.dates.assertNotInFuture(timezone, { returnDate });
    if (returnDate < fromDate(sale.invoiceDate)) {
      throw invalid("RETURN_BEFORE_SALE", "returnDate", "The return is dated before the invoice");
    }

    const originals = request.items.map(({ saleItemId, disposition }, index) => {
      const field = `items.${index}.saleItemId`;
      const original = sale.items.get(saleItemId);
      if (!original) throw invalid("SALE_ITEM_NOT_FOUND", field, "The invoice has no such line");
      const first = request.items.findIndex(
        (item) => item.saleItemId === saleItemId && item.disposition === disposition,
      );
      if (first < index) {
        const message = "List a line of the invoice only once for each condition of the goods";
        throw invalid("DUPLICATE_ITEM", field, message);
      }
      return original;
    });
    const ids = originals.map(({ productId }) => productId);
    const products = await this.products.lock(tx, tenantId, ids, purpose);
    const now = today(timezone);

    const returned = new Map<string, Decimal>();
    const items = originals.map((original, index) => {
      const { quantity: entered, disposition } = request.items[index]!;
      const quantity = exact(entered);
      const field = `items.${index}`;
      const product = products.get(original.productId);
      const decimalPlaces = product?.decimalPlaces ?? 0;
      assertQuantityFits(quantity, decimalPlaces, original.unitSymbol, `${field}.quantity`);
      const before = returned.get(original.id) ?? exact(original.returnedQuantity);
      const eligible = exact(original.quantity).minus(before);
      if (quantity.greaterThan(eligible)) {
        const message = `Only ${eligible.toFixed()} of this line can still be returned`;
        throw conflict("RETURN_QUANTITY_EXCEEDED", `${field}.quantity`, message);
      }
      returned.set(original.id, before.plus(quantity));
      const expiry = original.batch?.expiryDate;
      if (disposition === "SELLABLE" && expiry && fromDate(expiry) < now) {
        const message = "The batch has expired, so record the goods as expired";
        throw invalid("BATCH_EXPIRED", `${field}.disposition`, message);
      }
      return {
        saleItemId: original.id,
        quantity,
        disposition,
        isSellable: disposition === "SELLABLE",
        ...calculateReturn(original, before, quantity),
      };
    });

    const completes = [...sale.items.values()].every((line) =>
      exact(line.quantity).equals(returned.get(line.id) ?? line.returnedQuantity),
    );
    const total = (name: keyof TaxAmounts) => sum(items.map((item) => item[name]));
    const taxes = {
      taxableAmount: total("taxableAmount"),
      cgstAmount: total("cgstAmount"),
      sgstAmount: total("sgstAmount"),
      igstAmount: total("igstAmount"),
    };
    const totalTax = taxes.cgstAmount.plus(taxes.sgstAmount).plus(taxes.igstAmount);
    const amount = taxes.taxableAmount.plus(totalTax);
    const roundOff = returnRoundOff(sale.grandTotal, sale.credited, amount, completes);
    return {
      header: {
        saleId: sale.id,
        customerId: sale.customerId,
        supplyType: sale.supplyType,
        returnDate: toDate(returnDate),
        reason,
        notes,
        ...taxes,
        totalTax,
        roundOff,
        grandTotal: amount.plus(roundOff),
      },
      items,
      /** What of each of its lines has come back in all, this return included. */
      returned,
    };
  }

  /** Records what has come back in all of the lines of a locked sale, with the return that is being confirmed. */
  private async addReturned(
    tx: TenantClient,
    tenantId: string,
    sale: LockedSale,
    document: Omit<LineEvent, "type" | "quantity">,
    returned: Map<string, Decimal>,
  ) {
    const events = await lineEvents(tx, tenantId, sale.id);
    const lines = [...returned].map(([id, returnedQuantity]) => {
      const line = sale.items.get(id)!;
      const quantity = returnedQuantity.minus(line.returnedQuantity);
      const others = events.get(id) ?? [];
      const all: LineEvent[] = [...others, { ...document, type: "RETURN", quantity }];
      if (isContradictory(line.quantity, all) && !isContradictory(line.quantity, others)) {
        const message =
          `More of line ${line.lineNumber} was dispatched after this date than the return leaves. ` +
          "Correct the date, or cancel a later dispatch first";
        throw conflict("RETURN_CONTRADICTS_DISPATCH", "returnDate", message);
      }
      return {
        saleItemId: id,
        quantity,
        previously: line.dispatchableQuantity,
        dispatchableQuantity: dispatchableQuantity(line, all),
      };
    });
    await tx.$executeRaw`
      UPDATE sale_items s SET returned_quantity = s.returned_quantity + r.quantity,
        dispatchable_quantity = r.dispatchable, updated_at = now()
      FROM unnest(
        ${lines.map((line) => line.saleItemId)}::uuid[],
        ${lines.map((line) => line.quantity.toFixed())}::numeric[],
        ${lines.map((line) => line.dispatchableQuantity.toFixed())}::numeric[]
      ) AS r(id, quantity, dispatchable)
      WHERE s.tenant_id = ${tenantId}::uuid AND s.id = r.id`;
    return lines;
  }

  /**
   * Returns of one invoice wait for each other here, so together they cannot exceed what was sold. Its dispatches
   * wait too, so none is recorded or cancelled between the check of a return and its confirmation.
   */
  private async lockSale(tx: TenantClient, tenantId: string, id: string) {
    await lockSaleRow(tx, tenantId, id);
    const sale = await tx.sale.findFirst({
      where: { tenantId, id, status: "CONFIRMED" },
      select: {
        id: true,
        invoiceNumber: true,
        invoiceDate: true,
        customerId: true,
        supplyType: true,
        grandTotal: true,
        paidAmount: true,
        creditedAmount: true,
        outstandingAmount: true,
        items: {
          select: {
            id: true,
            lineNumber: true,
            productId: true,
            batchId: true,
            batch: { select: { expiryDate: true } },
            unitSymbol: true,
            unitCost: true,
            quantity: true,
            returnedQuantity: true,
            dispatchableQuantity: true,
            taxableAmount: true,
            cgstAmount: true,
            sgstAmount: true,
            igstAmount: true,
          },
        },
        returns: { where: { status: "CONFIRMED" }, select: { grandTotal: true } },
      },
    });
    if (!sale) throw saleNotAvailable();
    const { items, returns, ...header } = sale;
    return {
      ...header,
      credited: returns.reduce((total, { grandTotal }) => total.plus(grandTotal), ZERO),
      items: new Map(items.map((item) => [item.id, item])),
    };
  }

  /** Replaces the lines. Returns their IDs in the order given. */
  private async saveItems(
    tx: TenantClient,
    tenantId: string,
    saleId: string,
    salesReturnId: string,
    items: Omit<Prisma.SalesReturnItemCreateManyInput, "tenantId" | "saleId" | "salesReturnId">[],
  ): Promise<string[]> {
    await tx.salesReturnItem.deleteMany({ where: { tenantId, salesReturnId } });
    const saved = await tx.salesReturnItem.createManyAndReturn({
      data: items.map((item) => ({ ...item, tenantId, saleId, salesReturnId })),
      select: { id: true, saleItemId: true, disposition: true },
    });
    const ids = new Map(saved.map((row) => [`${row.saleItemId}/${row.disposition}`, row.id]));
    return items.map((item) => ids.get(`${item.saleItemId}/${item.disposition}`)!);
  }

  private async lockDraft(tx: TenantClient, tenantId: string, id: string): Promise<Values> {
    await tx.$queryRaw`SELECT 1 FROM sales_returns WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR UPDATE`;
    const row = await tx.salesReturn.findFirst({ where: { tenantId, id }, select: { ...VALUES, status: true } });
    if (!row) throw notFound();
    const { status, ...values } = row;
    if (status !== "DRAFT") throw notDraft("SALES_RETURN_NOT_DRAFT", "sales return");
    return values;
  }

  private async find(tx: TenantClient, tenantId: string, id: string): Promise<SalesReturnDetails> {
    const row = await tx.salesReturn.findFirst({
      where: { tenantId, id },
      select: {
        ...RETURN,
        items: { select: ITEM, orderBy: [{ saleItem: { lineNumber: "asc" } }, { disposition: "asc" }] },
      },
    });
    if (!row) throw notFound();
    const { items, ...rest } = row;
    return {
      ...view(rest),
      items: items.map(({ saleItem, ...item }) => {
        const { quantity: invoiceQuantity, ...line } = saleItem;
        return { ...line, ...item, invoiceQuantity };
      }),
    };
  }

  private async record(
    tx: TenantClient,
    action: `${string}.${string}`,
    entityId: string,
    { before, after }: { before?: object; after?: object },
  ): Promise<void> {
    await this.audit.record(tx, {
      action,
      entityType: "sales_return",
      entityId,
      before: before && json(before),
      after: after && json(after),
    });
  }
}

type LockedSale = Awaited<ReturnType<SalesReturnsService["lockSale"]>>;

const asRequest = ({ saleId, returnDate, reason, notes, items }: Omit<Values, "createdAt">): CreateSalesReturnDto => ({
  saleId,
  returnDate: fromDate(returnDate),
  reason,
  notes,
  items: items.map((item) => ({ ...item, quantity: item.quantity.toFixed() })),
});

/** What the audit log keeps of a draft, in one form however the request was written. */
const snapshot = ({ items, ...request }: CreateSalesReturnDto) => ({
  ...request,
  notes: request.notes ?? null,
  items: items
    .map(({ saleItemId, quantity, disposition }) => ({ saleItemId, disposition, quantity: exact(quantity).toFixed() }))
    .sort((a, b) => `${a.saleItemId}${a.disposition}`.localeCompare(`${b.saleItemId}${b.disposition}`)),
});

function view<Row extends ReturnRow>({ returnDate, sale, ...salesReturn }: Row) {
  const { grandTotal, appliedAmount, allocatedAmount, status } = salesReturn;
  return {
    ...salesReturn,
    returnDate: fromDate(returnDate),
    sale: { ...sale, invoiceDate: fromDate(sale.invoiceDate) },
    creditBalance: status === "CONFIRMED" ? exact(grandTotal).minus(appliedAmount).minus(allocatedAmount) : exact(ZERO),
  };
}

const notFound = () => new NotFoundException({ code: "SALES_RETURN_NOT_FOUND", message: "Sales return not found" });
