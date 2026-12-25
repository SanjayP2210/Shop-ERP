import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { type BusinessDate, fromDate, toDate } from "../../common/business-date.ts";
import { type Decimal, exact } from "../../common/decimal.ts";
import { conflict, invalid } from "../../common/errors.ts";
import { type TenantClient, TenantDatabase, type TenantScope } from "../../database/tenant-database.ts";
import { containsText } from "../../database/text-filter.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import type { PaymentStatus } from "../../generated/prisma/enums.ts";
import { SupplierLedgerService } from "../accounting/index.ts";
import { AuditService, auditValues, changedValues } from "../audit/index.ts";
import { ProductLookupService } from "../catalog/index.ts";
import { StockLedgerService, mayViewCost } from "../inventory/index.ts";
import { DocumentDatesService, DocumentNumbersService, IdempotencyService } from "../settings/index.ts";
import { TenantsService } from "../tenants/index.ts";
import type {
  CreatePurchaseReturnDto,
  ListPurchaseReturnsDto,
  UpdatePurchaseReturnDto,
} from "./dto/purchase-return.dto.ts";
import { totalsOf } from "./purchase-calculation.ts";
import { calculateReturn } from "../../common/document-calculation.ts";

/** Every amount, because each of them reveals the cost of the goods. */
const returnAmounts = (visible: boolean) => ({
  taxableAmount: visible,
  cgstAmount: visible,
  sgstAmount: visible,
  igstAmount: visible,
  totalTax: visible,
  roundOff: visible,
  grandTotal: visible,
  appliedAmount: visible,
});
const itemAmounts = (visible: boolean) => ({
  taxableAmount: visible,
  cgstAmount: visible,
  sgstAmount: visible,
  igstAmount: visible,
  lineTotal: visible,
});
type ReturnAmounts = Partial<Record<keyof ReturnType<typeof returnAmounts>, Decimal>>;
type ItemAmounts = Partial<Record<keyof ReturnType<typeof itemAmounts>, Decimal>>;

const RETURN = {
  id: true,
  returnNumber: true,
  purchase: { select: { id: true, purchaseNumber: true, supplierInvoiceNumber: true, supplierName: true } },
  supplierId: true,
  returnDate: true,
  reason: true,
  supplierCreditNoteNumber: true,
  supplyType: true,
  status: true,
  notes: true,
  financialYear: { select: { id: true, name: true } },
  confirmedAt: true,
  confirmedById: true,
  createdAt: true,
  createdById: true,
  updatedAt: true,
  updatedById: true,
} satisfies Prisma.PurchaseReturnSelect;

const ITEM = {
  id: true,
  purchaseItemId: true,
  quantity: true,
  purchaseItem: {
    select: {
      lineNumber: true,
      productId: true,
      productCode: true,
      productName: true,
      unitSymbol: true,
      batchId: true,
      batchNumber: true,
    },
  },
} satisfies Prisma.PurchaseReturnItemSelect;
type ItemRow = Prisma.PurchaseReturnItemGetPayload<{ select: typeof ITEM }>;

/** In a list, without the lines. Amounts are absent for users who may not see costs, not null. */
export type PurchaseReturn = Omit<Prisma.PurchaseReturnGetPayload<{ select: typeof RETURN }>, "returnDate"> & {
  returnDate: BusinessDate;
} & ReturnAmounts;
export type PurchaseReturnDetails = PurchaseReturn & {
  items: (Omit<ItemRow, "purchaseItem"> & ItemRow["purchaseItem"] & ItemAmounts)[];
};

/** The purchase line that goods go back to. */
const ORIGINAL = {
  id: true,
  productId: true,
  batchId: true,
  quantity: true,
  returnedQuantity: true,
  taxableAmount: true,
  cgstAmount: true,
  sgstAmount: true,
  igstAmount: true,
} satisfies Prisma.PurchaseItemSelect;

const VALUES = {
  purchaseId: true,
  returnDate: true,
  reason: true,
  notes: true,
  supplierCreditNoteNumber: true,
  roundOff: true,
  items: {
    select: { purchaseItemId: true, quantity: true },
    orderBy: { purchaseItem: { lineNumber: "asc" } },
  },
} satisfies Prisma.PurchaseReturnSelect;
type Values = Prisma.PurchaseReturnGetPayload<{ select: typeof VALUES }>;

/** Goods sent back to a supplier from one confirmed purchase bill. Only drafts can be changed. */
@Injectable()
export class PurchaseReturnsService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly tenants: TenantsService,
    private readonly products: ProductLookupService,
    private readonly dates: DocumentDatesService,
    private readonly numbers: DocumentNumbersService,
    private readonly idempotency: IdempotencyService,
    private readonly stock: StockLedgerService,
    private readonly supplierLedger: SupplierLedgerService,
    private readonly audit: AuditService,
  ) {}

  async list(query: ListPurchaseReturnsDto): Promise<{ rows: PurchaseReturn[]; total: number }> {
    const { search, status, supplierId, purchaseId, dateFrom, dateTo, sortBy, sortOrder } = query;
    return this.database.run(async (tx, { tenantId }) => {
      const where: Prisma.PurchaseReturnWhereInput = {
        tenantId,
        status,
        supplierId,
        purchaseId,
        returnDate: { gte: dateFrom && toDate(dateFrom), lte: dateTo && toDate(dateTo) },
        ...(search && {
          OR: [
            { returnNumber: containsText(search) },
            { supplierCreditNoteNumber: containsText(search) },
            { purchase: { purchaseNumber: containsText(search) } },
            { purchase: { supplierName: containsText(search) } },
          ],
        }),
      };
      const rows = await tx.purchaseReturn.findMany({
        where,
        select: { ...RETURN, ...returnAmounts(mayViewCost()) },
        orderBy: [{ [sortBy]: sortOrder }, { id: sortOrder }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      });
      return { rows: rows.map(viewReturn), total: await tx.purchaseReturn.count({ where }) };
    });
  }

  async get(id: string): Promise<PurchaseReturnDetails> {
    return this.database.run((tx, { tenantId }) => this.find(tx, tenantId, id));
  }

  async create(request: CreatePurchaseReturnDto, key: string | undefined): Promise<PurchaseReturnDetails> {
    return this.database.post(async (tx, scope) => {
      const { tenantId, userId } = scope;
      const id = await this.idempotency.once(tx, scope, key, "purchase-return.create", request, async () => {
        const purchase = await this.lockPurchase(tx, tenantId, request.purchaseId);
        const { header, items } = await this.prepare(tx, tenantId, purchase, request, "document");
        const { id } = await tx.purchaseReturn.create({
          data: { ...header, tenantId, createdById: userId, updatedById: userId },
          select: { id: true },
        });
        await this.saveItems(tx, tenantId, id, items);
        await this.record(tx, id, "create", { after: auditValues(snapshot(request)) });
        return id;
      });
      return this.find(tx, tenantId, id);
    });
  }

  async update(id: string, request: UpdatePurchaseReturnDto): Promise<PurchaseReturnDetails> {
    return this.database.post(async (tx, { tenantId, userId }) => {
      const draft = asRequest(await this.lockDraft(tx, tenantId, id));
      const purchase = await this.lockPurchase(tx, tenantId, draft.purchaseId);
      const changed = { ...draft, ...given(request) };
      const { header, items } = await this.prepare(tx, tenantId, purchase, changed, "document");
      const { before, after } = changedValues(snapshot(draft), snapshot(changed));
      if (Object.keys(after).length > 0) {
        await tx.purchaseReturn.update({
          where: { id, tenantId },
          data: { ...header, updatedById: userId },
          select: { id: true },
        });
        await this.saveItems(tx, tenantId, id, items);
        await this.record(tx, id, "update", { before, after });
      }
      return this.find(tx, tenantId, id);
    });
  }

  async delete(id: string): Promise<void> {
    await this.database.post(async (tx, { tenantId }) => {
      const draft = await this.lockDraft(tx, tenantId, id);
      await this.record(tx, id, "delete-draft", { before: auditValues(snapshot(asRequest(draft))) });
      await tx.purchaseReturn.delete({ where: { id, tenantId }, select: { id: true } });
    });
  }

  /**
   * Takes the goods out of stock and credits them. The status, number, stock, returned quantities, what is
   * owed for the purchase, supplier ledger and audit records are saved together, or nothing is.
   */
  async confirm(id: string, key: string | undefined): Promise<PurchaseReturnDetails> {
    return this.database.post(async (tx, scope) => {
      await this.idempotency.once(tx, scope, key, "purchase-return.confirm", { id }, async () => {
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
    const draft = asRequest(await this.lockDraft(tx, tenantId, id));
    const purchase = await this.lockPurchase(tx, tenantId, draft.purchaseId);
    const year = await this.dates.yearForPosting(tx, tenantId, timezone, "returnDate", draft.returnDate);

    // Again, because another return of the same goods may have been confirmed since. Then the quantity may be
    // too high now, and the last paisa of a line may be credited by another return than before.
    const { header, items } = await this.prepare(tx, tenantId, purchase, draft, "stock");
    const itemIds = await this.saveItems(tx, tenantId, id, items);

    // At the average cost, while the supplier credits the price paid (OQ-13). An inactive product may go back.
    await this.stock.post(tx, scope, {
      date: draft.returnDate,
      document: { type: "purchase_return", id },
      entries: items.map(({ purchaseItemId, quantity }, index) => {
        const original = purchase.items.get(purchaseItemId)!;
        return {
          source: { movementType: "PURCHASE_RETURN", purchaseReturnItemId: itemIds.get(purchaseItemId)! },
          productId: original.productId,
          batchId: original.batchId,
          quantity: quantity.negated(),
          reason: draft.reason,
          field: `items.${index}`,
        };
      }),
    });
    await tx.$executeRaw`
      UPDATE purchase_items p SET returned_quantity = p.returned_quantity + r.quantity, updated_at = now()
      FROM unnest(${items.map((item) => item.purchaseItemId)}::uuid[], ${items.map((item) => item.quantity.toFixed())}::numeric[])
        AS r(id, quantity)
      WHERE p.tenant_id = ${tenantId}::uuid AND p.id = r.id`;

    // The credit first lowers what is still owed for the purchase. The rest stays a credit with the supplier.
    const { grandTotal } = header;
    const owed = exact(purchase.outstandingAmount);
    const appliedAmount = owed.lessThan(grandTotal) ? owed : grandTotal;
    const outstandingAmount = owed.minus(appliedAmount);
    const creditedAmount = exact(purchase.creditedAmount).plus(appliedAmount);
    const paymentStatus: PaymentStatus = outstandingAmount.isZero()
      ? "PAID"
      : creditedAmount.plus(purchase.paidAmount).isZero()
        ? "UNPAID"
        : "PARTIALLY_PAID";
    await tx.purchase.update({
      where: { id: purchase.id, tenantId },
      data: { creditedAmount, outstandingAmount, paymentStatus },
      select: { id: true },
    });
    await this.supplierLedger.post(tx, scope, {
      supplierId: header.supplierId,
      date: draft.returnDate,
      source: { purchaseReturnId: id },
      amount: grandTotal,
      description: `Return of supplier invoice ${purchase.supplierInvoiceNumber}`,
    });

    const returnNumber = await this.numbers.next(tx, tenantId, "PURCHASE_RETURN", year);
    await tx.purchaseReturn.update({
      where: { id, tenantId },
      data: {
        ...header,
        status: "CONFIRMED",
        returnNumber,
        financialYearId: year.id,
        appliedAmount,
        confirmedAt: new Date(),
        confirmedById: userId,
        updatedById: userId,
      },
      select: { id: true },
    });
    await this.record(tx, id, "confirm", {
      before: { status: "DRAFT" },
      after: {
        status: "CONFIRMED",
        returnNumber,
        grandTotal: grandTotal.toFixed(),
        appliedAmount: appliedAmount.toFixed(),
      },
    });
  }

  /** Checks a return against its locked purchase, and calculates what it credits. */
  private async prepare(
    tx: TenantClient,
    tenantId: string,
    purchase: Awaited<ReturnType<PurchaseReturnsService["lockPurchase"]>>,
    request: CreatePurchaseReturnDto,
    purpose: "document" | "stock",
  ) {
    const { returnDate, reason, notes = null, supplierCreditNoteNumber = null } = request;
    const { timezone } = await this.tenants.documentSettings(tx, { lock: false });
    this.dates.assertNotInFuture(timezone, { returnDate });
    if (returnDate < fromDate(purchase.purchaseDate)) {
      throw invalid("RETURN_BEFORE_PURCHASE", "returnDate", "The return is dated before the purchase");
    }

    const originals = request.items.map(({ purchaseItemId }, index) => {
      const field = `items.${index}.purchaseItemId`;
      const original = purchase.items.get(purchaseItemId);
      if (!original) throw invalid("PURCHASE_ITEM_NOT_FOUND", field, "The purchase bill has no such line");
      if (request.items.findIndex((item) => item.purchaseItemId === purchaseItemId) < index) {
        throw invalid("DUPLICATE_ITEM", field, "A line of the purchase bill can be returned only once in a return");
      }
      return original;
    });
    const ids = originals.map(({ productId }) => productId);
    const products = await this.products.lock(tx, tenantId, ids, purpose);

    const items = originals.map((original, index) => {
      const quantity = exact(request.items[index]?.quantity ?? 0);
      const field = `items.${index}.quantity`;
      const decimalPlaces = products.get(original.productId)?.decimalPlaces ?? 0;
      if (quantity.decimalPlaces() > decimalPlaces) {
        throw invalid("QUANTITY_TOO_PRECISE", field, `The quantity can have at most ${decimalPlaces} decimals`);
      }
      const eligible = exact(original.quantity).minus(original.returnedQuantity);
      if (quantity.greaterThan(eligible)) {
        const message = `Only ${eligible.toFixed()} of this line can still be returned`;
        throw conflict("RETURN_QUANTITY_EXCEEDED", field, message);
      }
      return {
        purchaseItemId: original.id,
        purchaseId: purchase.id,
        quantity,
        ...calculateReturn(original, original.returnedQuantity, quantity),
      };
    });
    return {
      header: {
        purchaseId: purchase.id,
        supplierId: purchase.supplierId,
        supplyType: purchase.supplyType,
        returnDate: toDate(returnDate),
        reason,
        notes,
        supplierCreditNoteNumber,
        ...totalsOf(items, exact(request.roundOff ?? 0)),
      },
      items,
    };
  }

  /** Returns of one purchase wait for each other here, so together they cannot exceed what was purchased. */
  private async lockPurchase(tx: TenantClient, tenantId: string, id: string) {
    await tx.$queryRaw`SELECT 1 FROM purchases WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR UPDATE`;
    const purchase = await tx.purchase.findFirst({
      where: { tenantId, id, status: "CONFIRMED" },
      select: {
        id: true,
        supplierId: true,
        supplierInvoiceNumber: true,
        supplyType: true,
        purchaseDate: true,
        paidAmount: true,
        creditedAmount: true,
        outstandingAmount: true,
        items: { select: ORIGINAL },
      },
    });
    if (!purchase) {
      throw invalid("PURCHASE_BILL_NOT_AVAILABLE", "purchaseId", "The business has no such confirmed purchase bill");
    }
    return { ...purchase, items: new Map(purchase.items.map((item) => [item.id, item])) };
  }

  /** Replaces the lines. Returns their IDs by that of the purchase line. */
  private async saveItems(
    tx: TenantClient,
    tenantId: string,
    purchaseReturnId: string,
    items: Omit<Prisma.PurchaseReturnItemCreateManyInput, "tenantId" | "purchaseReturnId">[],
  ): Promise<Map<string, string>> {
    await tx.purchaseReturnItem.deleteMany({ where: { tenantId, purchaseReturnId } });
    const saved = await tx.purchaseReturnItem.createManyAndReturn({
      data: items.map((item) => ({ ...item, tenantId, purchaseReturnId })),
      select: { id: true, purchaseItemId: true },
    });
    return new Map(saved.map(({ id, purchaseItemId }) => [purchaseItemId, id]));
  }

  private async find(tx: TenantClient, tenantId: string, id: string): Promise<PurchaseReturnDetails> {
    const visible = mayViewCost();
    const row = await tx.purchaseReturn.findFirst({
      where: { tenantId, id },
      select: {
        ...RETURN,
        ...returnAmounts(visible),
        items: { select: { ...ITEM, ...itemAmounts(visible) }, orderBy: { purchaseItem: { lineNumber: "asc" } } },
      },
    });
    if (!row) throw notFound();
    const { items, ...rest } = row;
    return {
      ...viewReturn(rest),
      items: items.map(({ purchaseItem, ...item }) => ({ ...item, ...purchaseItem })),
    };
  }

  private async lockDraft(tx: TenantClient, tenantId: string, id: string): Promise<Values> {
    await tx.$queryRaw`
      SELECT 1 FROM purchase_returns WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR UPDATE`;
    const row = await tx.purchaseReturn.findFirst({ where: { tenantId, id }, select: { ...VALUES, status: true } });
    if (!row) throw notFound();
    const { status, ...values } = row;
    if (status !== "DRAFT") {
      throw new ConflictException({
        code: "PURCHASE_RETURN_NOT_DRAFT",
        message: "The purchase return is no longer a draft, so it cannot be changed or confirmed",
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
      action: `purchase-return.${action}`,
      entityType: "purchase_return",
      entityId,
      ...values,
    });
  }
}

/** A saved draft in the form of a request, to be checked and calculated like a new one. */
const asRequest = ({ returnDate, roundOff, items, ...values }: Values): CreatePurchaseReturnDto => ({
  ...values,
  returnDate: fromDate(returnDate),
  roundOff: roundOff.toFixed(),
  items: items.map(({ purchaseItemId, quantity }) => ({ purchaseItemId, quantity: quantity.toFixed() })),
});

/** What the audit log keeps. The lines are one text, so that they can be compared. */
const snapshot = ({ items, roundOff, notes, supplierCreditNoteNumber, ...values }: CreatePurchaseReturnDto) => ({
  purchaseId: values.purchaseId,
  returnDate: values.returnDate,
  reason: values.reason,
  notes: notes ?? null,
  supplierCreditNoteNumber: supplierCreditNoteNumber ?? null,
  roundOff: exact(roundOff ?? 0).toFixed(),
  items: JSON.stringify(
    items.map(({ purchaseItemId, quantity }) => ({ purchaseItemId, quantity: exact(quantity).toFixed() })),
  ),
});

const given = (request: UpdatePurchaseReturnDto) =>
  Object.fromEntries(Object.entries(request).filter(([, value]) => value !== undefined)) as UpdatePurchaseReturnDto;

const viewReturn = <Row extends { returnDate: Date }>({ returnDate, ...row }: Row) => ({
  ...row,
  returnDate: fromDate(returnDate),
});

const notFound = () =>
  new NotFoundException({ code: "PURCHASE_RETURN_NOT_FOUND", message: "Purchase return not found" });
