import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { type BusinessDate, fromDate, toDate } from "../../common/business-date.ts";
import { type Decimal, exact } from "../../common/decimal.ts";
import { conflict, invalid } from "../../common/errors.ts";
import { type TenantClient, TenantDatabase, type TenantScope } from "../../database/tenant-database.ts";
import { containsText } from "../../database/text-filter.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import { AuditService } from "../audit/index.ts";
import { ProductLookupService } from "../catalog/index.ts";
import { DocumentDatesService, DocumentNumbersService, IdempotencyService } from "../settings/index.ts";
import { TenantsService } from "../tenants/index.ts";
import { dispatchStatus, dispatchableQuantity, mayBeReturned, pendingQuantity } from "./dispatch-status.ts";
import {
  assertQuantityFits,
  json,
  lineEvents,
  lockSaleRow,
  noLongerDispatchable,
  saleNotAvailable,
} from "./documents.ts";
import type { CreateDispatchDto, ListDispatchesDto } from "./dto/dispatch.dto.ts";

const DISPATCH = {
  id: true,
  dispatchNumber: true,
  dispatchDate: true,
  status: true,
  remarks: true,
  saleId: true,
  sale: { select: { invoiceNumber: true, customerId: true, customerName: true, shippingAddress: true } },
  financialYear: { select: { id: true, name: true } },
  cancelledAt: true,
  cancelledById: true,
  cancellationReason: true,
  createdAt: true,
  createdById: true,
  updatedAt: true,
} satisfies Prisma.DispatchSelect;

const ITEM = {
  id: true,
  saleItemId: true,
  quantity: true,
  saleItem: {
    select: {
      lineNumber: true,
      productId: true,
      productCode: true,
      productName: true,
      unitSymbol: true,
      batchNumber: true,
      quantity: true,
      dispatchableQuantity: true,
      dispatchedQuantity: true,
      returnedQuantity: true,
    },
  },
} satisfies Prisma.DispatchItemSelect;

export type Dispatch = Omit<Prisma.DispatchGetPayload<{ select: typeof DISPATCH }>, "dispatchDate"> & {
  dispatchDate: BusinessDate;
};
export type DispatchDetails = Dispatch & {
  items: {
    id: string;
    saleItemId: string;
    lineNumber: number;
    productId: string;
    productCode: string;
    productName: string;
    unitSymbol: string;
    batchNumber: string | null;
    /** In this dispatch. */
    quantity: Decimal;
    invoiceQuantity: Decimal;
    /** Without the goods that were returned before they were dispatched. */
    dispatchableQuantity: Decimal;
    /** By all active dispatches of the invoice, now. */
    dispatchedQuantity: Decimal;
    returnedQuantity: Decimal;
    pendingQuantity: Decimal;
  }[];
};

/** Goods of confirmed invoices leaving the shop. Dispatches move no stock and are never edited. */
@Injectable()
export class DispatchesService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly tenants: TenantsService,
    private readonly products: ProductLookupService,
    private readonly dates: DocumentDatesService,
    private readonly numbers: DocumentNumbersService,
    private readonly idempotency: IdempotencyService,
    private readonly audit: AuditService,
  ) {}

  async list(query: ListDispatchesDto): Promise<{ rows: Dispatch[]; total: number }> {
    const { search, status, saleId, customerId, dateFrom, dateTo, sortBy, sortOrder } = query;
    return this.database.run(async (tx, { tenantId }) => {
      const where: Prisma.DispatchWhereInput = {
        tenantId,
        status,
        saleId,
        sale: { customerId },
        dispatchDate: { gte: dateFrom && toDate(dateFrom), lte: dateTo && toDate(dateTo) },
        ...(search && {
          OR: [
            { dispatchNumber: containsText(search) },
            { sale: { invoiceNumber: containsText(search) } },
            { sale: { customerName: containsText(search) } },
          ],
        }),
      };
      const rows = await tx.dispatch.findMany({
        where,
        select: DISPATCH,
        orderBy: [{ [sortBy]: sortOrder }, { id: sortOrder }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      });
      return { rows: rows.map(view), total: await tx.dispatch.count({ where }) };
    });
  }

  async get(id: string): Promise<DispatchDetails> {
    return this.database.run((tx, { tenantId }) => this.find(tx, tenantId, id));
  }

  async create(request: CreateDispatchDto, key: string | undefined): Promise<DispatchDetails> {
    return this.database.post(async (tx, scope) => {
      const id = await this.idempotency.once(tx, scope, key, "dispatch.create", request, () =>
        this.insert(tx, scope, request),
      );
      return this.find(tx, scope.tenantId, id);
    });
  }

  /**
   * Makes its goods pending again, which returned goods must never be. The record stays, with who cancelled it and why.
   */
  async cancel(id: string, reason: string, key: string | undefined): Promise<DispatchDetails> {
    return this.database.post(async (tx, scope) => {
      const { tenantId, userId } = scope;
      await this.idempotency.once(tx, scope, key, "dispatch.cancel", { id, reason }, async () => {
        const found = await tx.dispatch.findFirst({ where: { tenantId, id }, select: { saleId: true } });
        if (!found) throw notFound();
        await lockSaleRow(tx, tenantId, found.saleId);
        const dispatch = await tx.dispatch.findFirstOrThrow({
          where: { tenantId, id },
          select: {
            id: true,
            status: true,
            items: {
              select: {
                saleItemId: true,
                quantity: true,
                saleItem: { select: { quantity: true, dispatchableQuantity: true } },
              },
            },
          },
        });
        if (dispatch.status !== "ACTIVE") {
          const message = "The dispatch is already cancelled";
          throw new ConflictException({ code: "DISPATCH_NOT_ACTIVE", message });
        }
        const events = await lineEvents(tx, tenantId, found.saleId);
        const eventsOf = (saleItemId: string) => events.get(saleItemId) ?? [];
        // With the ID as it is stored. The one in the URL may be in capitals.
        if (dispatch.items.some(({ saleItemId }) => mayBeReturned(dispatch.id, eventsOf(saleItemId)))) {
          const message = "Some of these goods were returned after the dispatch, so it can no longer be cancelled";
          throw new ConflictException({ code: "DISPATCH_HAS_RETURNS", message });
        }
        await tx.dispatch.update({
          where: { id, tenantId },
          data: { status: "CANCELLED", cancelledAt: new Date(), cancelledById: userId, cancellationReason: reason },
          select: { id: true },
        });
        const lines = dispatch.items.map(({ saleItemId, quantity, saleItem }) => {
          const others = eventsOf(saleItemId).filter(({ documentId }) => documentId !== dispatch.id);
          return {
            saleItemId,
            quantity: quantity.negated(),
            previously: saleItem.dispatchableQuantity,
            dispatchableQuantity: dispatchableQuantity(saleItem, others),
          };
        });
        await this.addDispatched(tx, tenantId, lines);
        await this.audit.record(tx, {
          action: "dispatch.cancel",
          entityType: "dispatch",
          entityId: id,
          before: { status: "ACTIVE" },
          after: {
            status: "CANCELLED",
            reason,
            dispatchStatus: await this.statusOf(tx, tenantId, found.saleId),
            noLongerDispatchable: noLongerDispatchable(lines),
          },
        });
        return id;
      });
      return this.find(tx, tenantId, id);
    });
  }

  private async insert(tx: TenantClient, scope: TenantScope, request: CreateDispatchDto): Promise<string> {
    const { tenantId, userId } = scope;
    const { saleId, dispatchDate, remarks = null, items } = request;
    const { timezone } = await this.tenants.documentSettings(tx, { lock: true });
    await lockSaleRow(tx, tenantId, saleId);
    const sale = await tx.sale.findFirst({
      where: { tenantId, id: saleId, status: "CONFIRMED" },
      select: {
        invoiceDate: true,
        items: {
          select: {
            id: true,
            productId: true,
            dispatchableQuantity: true,
            dispatchedQuantity: true,
            unitSymbol: true,
          },
        },
      },
    });
    if (!sale) throw saleNotAvailable();
    if (dispatchDate < fromDate(sale.invoiceDate)) {
      const message = "The dispatch is dated before the invoice";
      throw invalid("DISPATCH_BEFORE_SALE", "dispatchDate", message);
    }
    const year = await this.dates.yearForPosting(tx, tenantId, timezone, "dispatchDate", dispatchDate);

    const lines = new Map(sale.items.map((line) => [line.id, line]));
    const productIds = sale.items.map(({ productId }) => productId);
    const products = await this.products.lock(tx, tenantId, productIds, "document");
    const dispatched = items.map(({ saleItemId, quantity: entered }, index) => {
      const field = `items.${index}`;
      const line = lines.get(saleItemId);
      if (!line) throw invalid("SALE_ITEM_NOT_FOUND", `${field}.saleItemId`, "The invoice has no such line");
      if (items.findIndex((item) => item.saleItemId === saleItemId) < index) {
        const message = "A line of the invoice can be listed only once in a dispatch";
        throw invalid("DUPLICATE_ITEM", `${field}.saleItemId`, message);
      }
      const quantity = exact(entered);
      const decimalPlaces = products.get(line.productId)?.decimalPlaces ?? 0;
      assertQuantityFits(quantity, decimalPlaces, line.unitSymbol, `${field}.quantity`);
      const pending = pendingQuantity(line);
      if (quantity.greaterThan(pending)) {
        const message = `Only ${pending.toFixed()} of this line is still to be dispatched`;
        throw conflict("DISPATCH_QUANTITY_EXCEEDED", `${field}.quantity`, message);
      }
      return { saleItemId, quantity, dispatchableQuantity: line.dispatchableQuantity };
    });

    const dispatchNumber = await this.numbers.next(tx, tenantId, "DISPATCH", year);
    const { id } = await tx.dispatch.create({
      data: {
        tenantId,
        dispatchNumber,
        financialYearId: year.id,
        saleId,
        dispatchDate: toDate(dispatchDate),
        remarks,
        createdById: userId,
      },
      select: { id: true },
    });
    await tx.dispatchItem.createMany({
      data: dispatched.map(({ saleItemId, quantity }) => ({ tenantId, saleId, dispatchId: id, saleItemId, quantity })),
    });
    await this.addDispatched(tx, tenantId, dispatched);
    await this.audit.record(tx, {
      action: "dispatch.create",
      entityType: "dispatch",
      entityId: id,
      after: json({
        dispatchNumber,
        saleId,
        dispatchDate,
        items: dispatched.map(({ saleItemId, quantity }) => ({ saleItemId, quantity: quantity.toFixed() })),
        dispatchStatus: await this.statusOf(tx, tenantId, saleId),
      }),
    });
    return id;
  }

  /** The database refuses a total below zero, above what is dispatchable, or other than that of the active dispatches. */
  private async addDispatched(
    tx: TenantClient,
    tenantId: string,
    items: { saleItemId: string; quantity: Decimal; dispatchableQuantity: Decimal }[],
  ): Promise<void> {
    await tx.$executeRaw`
      UPDATE sale_items s SET dispatched_quantity = s.dispatched_quantity + d.quantity,
        dispatchable_quantity = d.dispatchable, updated_at = now()
      FROM unnest(
        ${items.map((item) => item.saleItemId)}::uuid[],
        ${items.map((item) => item.quantity.toFixed())}::numeric[],
        ${items.map((item) => item.dispatchableQuantity.toFixed())}::numeric[]
      ) AS d(id, quantity, dispatchable)
      WHERE s.tenant_id = ${tenantId}::uuid AND s.id = d.id`;
  }

  private async statusOf(tx: TenantClient, tenantId: string, saleId: string) {
    const where = { tenantId, saleId };
    const select = { dispatchableQuantity: true, dispatchedQuantity: true };
    return dispatchStatus(await tx.saleItem.findMany({ where, select }));
  }

  private async find(tx: TenantClient, tenantId: string, id: string): Promise<DispatchDetails> {
    const row = await tx.dispatch.findFirst({
      where: { tenantId, id },
      select: { ...DISPATCH, items: { select: ITEM, orderBy: { saleItem: { lineNumber: "asc" } } } },
    });
    if (!row) throw notFound();
    const { items, ...dispatch } = row;
    return {
      ...view(dispatch),
      items: items.map(({ saleItem, ...item }) => {
        const { quantity: invoiceQuantity, ...line } = saleItem;
        const pending = pendingQuantity(saleItem);
        return { ...line, ...item, invoiceQuantity, pendingQuantity: pending };
      }),
    };
  }
}

const view = <Row extends { dispatchDate: Date }>({ dispatchDate, ...dispatch }: Row) => ({
  ...dispatch,
  dispatchDate: fromDate(dispatchDate),
});

const notFound = () => new NotFoundException({ code: "DISPATCH_NOT_FOUND", message: "Dispatch not found" });
