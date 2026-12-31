import { ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { type BusinessDate, fromDate, toDate, today } from "../../common/business-date.ts";
import { requireTenant } from "../../common/context/request-context.ts";
import { type Decimal, ZERO, exact } from "../../common/decimal.ts";
import { invalid } from "../../common/errors.ts";
import type { FieldError } from "../../common/types/api-response.ts";
import { type TenantClient, TenantDatabase, type TenantScope } from "../../database/tenant-database.ts";
import { containsText } from "../../database/text-filter.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import type { GstTreatment } from "../../generated/prisma/enums.ts";
import type { PermissionCode } from "../access/index.ts";
import { CustomerLedgerService } from "../accounting/index.ts";
import { AuditService } from "../audit/index.ts";
import { ProductLookupService } from "../catalog/index.ts";
import { CustomersService } from "../customers/index.ts";
import { BatchesService, StockLedgerService, mayViewCost } from "../inventory/index.ts";
import { MOBILE } from "../parties/index.ts";
import { DocumentDatesService, DocumentNumbersService, IdempotencyService } from "../settings/index.ts";
import {
  BankDetailsService,
  type DocumentBankDetails,
  type DocumentSettings,
  TenantsService,
} from "../tenants/index.ts";
import { type DispatchState, dispatchStatus } from "./dispatch-status.ts";
import { assertQuantityFits, given, json, lockSaleRow, notDraft } from "./documents.ts";
import type { CreateCounterSaleDto, CreateSaleDto, ListSalesDto, UpdateSaleDto } from "./dto/sale.dto.ts";
import {
  type InvoiceFacts,
  classificationRefusal,
  documentTypeOf,
  gstRefusal,
  missingDetails,
} from "./invoice-document.ts";
import { calculateSale, exceedsMrp, isExceptionalDiscount, onPriceBasis } from "./sales-calculation.ts";

const AUTHORIZE_DISCOUNT: PermissionCode = "sales:authorize-discount";
/** Whoever may change the tax rate of a product may also enter another one for a line (AD-27). */
const ENTER_GST_RATE: PermissionCode = "products:update-prices";

const SALE = {
  id: true,
  invoiceNumber: true,
  invoiceDate: true,
  customerId: true,
  customerName: true,
  customerPhone: true,
  customerGstin: true,
  placeOfSupply: true,
  supplyType: true,
  pricesIncludeTax: true,
  isCounterSale: true,
  subtotal: true,
  invoiceDiscountAmount: true,
  discountAmount: true,
  effectiveDiscountPercent: true,
  discountAuthorizedById: true,
  taxableAmount: true,
  cgstAmount: true,
  sgstAmount: true,
  igstAmount: true,
  totalTax: true,
  roundOff: true,
  grandTotal: true,
  paidAmount: true,
  creditedAmount: true,
  outstandingAmount: true,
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
} satisfies Prisma.SaleSelect;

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
  listPrice: true,
  unitPrice: true,
  grossAmount: true,
  lineDiscountAmount: true,
  invoiceDiscountShare: true,
  gstRate: true,
  gstTreatment: true,
  listGstRate: true,
  listGstTreatment: true,
  taxableAmount: true,
  cgstAmount: true,
  sgstAmount: true,
  igstAmount: true,
  lineTotal: true,
  returnedQuantity: true,
  dispatchableQuantity: true,
  dispatchedQuantity: true,
} satisfies Prisma.SaleItemSelect;

const SELLER = {
  sellerName: true,
  sellerGstin: true,
  sellerStateCode: true,
  sellerAddress: true,
  sellerPhone: true,
  sellerEmail: true,
  sellerPan: true,
  sellerDrugLicenceNumbers: true,
  sellerIsCompositionTaxpayer: true,
  documentType: true,
  billingAddress: true,
  shippingAddress: true,
} satisfies Prisma.SaleSelect;

type SaleRow = Prisma.SaleGetPayload<{ select: typeof SALE }>;
type ItemRow = Prisma.SaleItemGetPayload<{ select: typeof ITEM }> & { unitCost?: Decimal | null };

/** In a list, without the lines. */
export type Sale = Omit<SaleRow, "invoiceDate"> & {
  invoiceDate: BusinessDate;
  /** Of a confirmed sale, from its active dispatches. Null otherwise. */
  dispatchStatus: DispatchState | null;
};
export type SaleDetails = Sale &
  Prisma.SaleGetPayload<{ select: typeof SELLER }> & {
    items: (Omit<ItemRow, "expiryDate"> & { expiryDate: BusinessDate | null })[];
  };

export interface SavedSale {
  sale: SaleDetails;
  warnings: FieldError[];
}

/** What a user enters, and what decides whether a saved draft still adds up. */
const VALUES = {
  customerId: true,
  invoiceDate: true,
  notes: true,
  pricesIncludeTax: true,
  supplyType: true,
  invoiceDiscountAmount: true,
  taxableAmount: true,
  totalTax: true,
  grandTotal: true,
  effectiveDiscountPercent: true,
  isCounterSale: true,
  updatedAt: true,
  items: {
    select: {
      productId: true,
      batchId: true,
      quantity: true,
      unitPrice: true,
      lineDiscountAmount: true,
      gstRate: true,
      gstTreatment: true,
      listGstRate: true,
      listGstTreatment: true,
    },
    orderBy: { lineNumber: "asc" },
  },
} satisfies Prisma.SaleSelect;
type Values = Prisma.SaleGetPayload<{ select: typeof VALUES }>;

/** A sale that was checked and calculated, but not saved. */
type Prepared = Awaited<ReturnType<SalesService["prepare"]>>;

/**
 * Sales invoices. Only drafts can be changed. A confirmed sale has taken its goods out of stock, and is
 * corrected by a return or, while nothing has left the shop, by cancelling it.
 */
@Injectable()
export class SalesService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly tenants: TenantsService,
    private readonly bankDetails: BankDetailsService,
    private readonly customers: CustomersService,
    private readonly products: ProductLookupService,
    private readonly dates: DocumentDatesService,
    private readonly numbers: DocumentNumbersService,
    private readonly idempotency: IdempotencyService,
    private readonly batches: BatchesService,
    private readonly stock: StockLedgerService,
    private readonly customerLedger: CustomerLedgerService,
    private readonly audit: AuditService,
  ) {}

  async list(query: ListSalesDto): Promise<{ rows: Sale[]; total: number }> {
    const { search, status, customerId, productId, batchNumber, paymentStatus, dispatchStatus: dispatch } = query;
    const { dateFrom, dateTo, sortBy, sortOrder } = query;
    return this.database.run(async (tx, { tenantId }) => {
      const where: Prisma.SaleWhereInput = {
        tenantId,
        status,
        customerId,
        paymentStatus,
        invoiceDate: { gte: dateFrom && toDate(dateFrom), lte: dateTo && toDate(dateTo) },
        AND: [
          productId ? { items: { some: { productId } } } : {},
          batchNumber ? { items: { some: { batchNumber: containsText(batchNumber) } } } : {},
          dispatch ? whereDispatched(tx, dispatch) : {},
          search ? { OR: [{ invoiceNumber: containsText(search) }, { customerName: containsText(search) }] } : {},
        ],
      };
      const rows = await tx.sale.findMany({
        where,
        select: { ...SALE, items: { select: { dispatchableQuantity: true, dispatchedQuantity: true } } },
        orderBy: [{ [sortBy]: sortOrder }, { id: sortOrder }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      });
      return {
        rows: rows.map(({ items, ...sale }) => viewSale(sale, items)),
        total: await tx.sale.count({ where }),
      };
    });
  }

  /** A draft comes with what to know about its GST before it is confirmed. */
  async get(id: string): Promise<SaleDetails & { gstWarnings?: string[] }> {
    return this.database.run(async (tx, { tenantId }) => {
      const sale = await this.find(tx, tenantId, id);
      if (sale.status !== "DRAFT") return sale;
      return { ...sale, gstWarnings: await this.gstWarnings(tx, tenantId, sale) };
    });
  }

  /**
   * Where the customer pays an issued invoice, as it was when the invoice was confirmed. Null if the business had
   * entered nothing then. Apart from the sale, so that the account number is only read to show the invoice.
   */
  async invoiceBankDetails(id: string): Promise<DocumentBankDetails | null> {
    return this.database.run(async (tx, { tenantId }) => {
      const sale = await tx.sale.findFirst({ where: { tenantId, id }, select: { bankDetailsId: true } });
      if (!sale) throw notFound();
      return sale.bankDetailsId ? this.bankDetails.version(tx, tenantId, sale.bankDetailsId) : null;
    });
  }

  async create(request: CreateSaleDto, key: string | undefined): Promise<SavedSale> {
    return this.database.post(async (tx, scope) => {
      const id = await this.idempotency.once(tx, scope, key, "sale.create", request, async () => {
        const settings = await this.tenants.documentSettings(tx, { lock: true });
        return this.insertDraft(tx, scope, settings, request);
      });
      return this.saved(tx, scope.tenantId, id);
    });
  }

  /** Like {@link create}, for a customer who is not known yet. Nobody is added if the sale cannot be saved. */
  async createCounterSale(
    { customer, customerId: chosenId, ...request }: CreateCounterSaleDto,
    key: string | undefined,
  ): Promise<SavedSale> {
    if ((customer === undefined) === (chosenId === undefined)) {
      throw invalid("CUSTOMER_REQUIRED", "customer", "Enter the customer, or choose a debtor");
    }
    return this.database.post(async (tx, scope) => {
      let found: FieldError[] = [];
      const body = { customer, customerId: chosenId, ...request };
      const id = await this.idempotency.once(tx, scope, key, "sale.create-counter", body, async () => {
        const settings = await this.tenants.documentSettings(tx, { lock: true });
        if (settings.stateCode === null) throw stateRequired();
        let customerId = chosenId;
        if (customer) {
          const { id, warnings } = await this.customers.forCounterSale(tx, scope, customer, settings.stateCode);
          customerId = id;
          found = warnings;
        }
        return this.insertDraft(tx, scope, settings, { ...request, customerId: customerId! }, true);
      });
      const { sale, warnings } = await this.saved(tx, scope.tenantId, id);
      return { sale, warnings: [...found, ...warnings] };
    });
  }

  private async insertDraft(
    tx: TenantClient,
    { tenantId, userId }: TenantScope,
    settings: DocumentSettings,
    request: CreateSaleDto,
    isCounterSale = false,
  ): Promise<string> {
    const sale = await this.prepare(tx, tenantId, settings, request, settings.salesPricesIncludeTax, "document");
    if (isCounterSale) assertCounterDetails(sale);
    const { id } = await tx.sale.create({
      data: { ...sale.header, isCounterSale, tenantId, createdById: userId, updatedById: userId },
      select: { id: true },
    });
    await this.saveItems(tx, tenantId, id, sale.items, []);
    await this.record(tx, id, "create", { after: snapshot(sale) });
    return id;
  }

  async update(id: string, request: UpdateSaleDto): Promise<SavedSale> {
    return this.database.post(async (tx, { tenantId, userId }) => {
      const settings = await this.tenants.documentSettings(tx, { lock: true });
      const draft = await this.lockDraft(tx, tenantId, id);
      const merged = { ...asRequest(draft), ...given(request) };
      // On the price basis that the draft was created with, whatever the setting says now.
      const sale = await this.prepare(tx, tenantId, settings, merged, draft.pricesIncludeTax, "document", draft);
      // A draft stays a counter sale, also for another debtor.
      if (draft.isCounterSale && sale.header.customerId !== draft.customerId) assertCounterDetails(sale);
      const [before, after] = differences(snapshot(draft), snapshot(sale));
      if (Object.keys(after).length > 0) {
        const itemIds = await this.removeItems(tx, tenantId, id);
        await tx.sale.update({
          where: { id, tenantId },
          data: { ...sale.header, updatedById: userId },
          select: { id: true },
        });
        await this.saveItems(tx, tenantId, id, sale.items, itemIds);
        await this.record(tx, id, "update", { before, after });
      }
      return this.saved(tx, tenantId, id);
    });
  }

  async delete(id: string): Promise<void> {
    await this.database.post(async (tx, { tenantId }) => {
      const draft = await this.lockDraft(tx, tenantId, id);
      await this.record(tx, id, "delete-draft", { before: snapshot(draft) });
      await tx.sale.delete({ where: { id, tenantId }, select: { id: true } });
    });
  }

  /**
   * Issues the invoice. Its number, the stock that leaves, what the customer owes and the audit records are
   * saved together, or nothing is.
   *
   * @param reviewed `updatedAt` of the draft that the user has seen.
   */
  async confirm(id: string, reviewed: string | undefined, key: string | undefined): Promise<SaleDetails> {
    return this.database.post(async (tx, scope) => {
      await this.idempotency.once(tx, scope, key, "sale.confirm", { id, updatedAt: reviewed }, async () => {
        await this.postDraft(tx, scope, id, reviewed);
        return id;
      });
      return this.find(tx, scope.tenantId, id);
    });
  }

  /** Takes an invoice back while none of its goods has been dispatched or returned. */
  async cancel(id: string, reason: string, key: string | undefined): Promise<SaleDetails> {
    return this.database.post(async (tx, scope) => {
      await this.idempotency.once(tx, scope, key, "sale.cancel", { id, reason }, async () => {
        await this.reverse(tx, scope, id, reason);
        return id;
      });
      return this.find(tx, scope.tenantId, id);
    });
  }

  /** Locks in the fixed order of transaction-architecture.md. */
  private async postDraft(
    tx: TenantClient,
    scope: TenantScope,
    id: string,
    reviewed: string | undefined,
  ): Promise<void> {
    const { tenantId, userId } = scope;
    const settings = await this.tenants.documentSettings(tx, { lock: true });
    const draft = await this.lockDraft(tx, tenantId, id);
    // The draft was read under its lock, so it stays this version until the transaction ends.
    const version = draft.updatedAt.toISOString();
    if (reviewed !== undefined && reviewed !== version) {
      throw outdated("The invoice was changed after you reviewed it. Load it again, and check it before you confirm");
    }
    const date = fromDate(draft.invoiceDate);
    const year = await this.dates.yearForPosting(tx, tenantId, settings.timezone, "invoiceDate", date);

    // Everything is checked and calculated again, because the customer, the products, their prices or the
    // batches may have changed since the draft was saved.
    const sale = await this.prepare(tx, tenantId, settings, asRequest(draft), draft.pricesIncludeTax, "stock", draft);
    const changed = (["supplyType", "taxableAmount", "totalTax", "grandTotal"] as const).some(
      (field) => String(sale.header[field]) !== String(draft[field]),
    );
    if (changed) {
      throw outdated("The tax of this invoice has changed since it was saved. Save it again and check the total");
    }

    // The customer may have lost a detail since the draft was saved.
    if (draft.isCounterSale) assertCounterDetails(sale);
    const facts = invoiceFacts(settings, sale.header, sale.items);
    const refusal = gstRefusal(settings, sale.header.totalTax) ?? classificationRefusal(facts);
    if (refusal) throw new ConflictException(refusal);

    const { effectiveDiscountPercent, grandTotal, customerId } = sale.header;
    const exceptional = isExceptionalDiscount(effectiveDiscountPercent);
    // Whoever authorizes a discount must have been able to see it on the draft.
    if (exceptional && effectiveDiscountPercent.greaterThan(draft.effectiveDiscountPercent)) {
      throw outdated("List prices have changed, so the discount is now larger. Save the invoice again and check it");
    }
    if (exceptional && !requireTenant().permissions.has(AUTHORIZE_DISCOUNT)) {
      const message = `A discount of ${effectiveDiscountPercent.toFixed()}% needs an owner or admin to confirm it`;
      throw new ForbiddenException({ code: "DISCOUNT_NOT_AUTHORIZED", message });
    }
    // Such an approval holds for one version of the draft, because others can change it until it is confirmed.
    if (reviewed === undefined && (exceptional || this.dates.isBackdated(settings.timezone, date))) {
      const message = "Review the invoice, and confirm it with the updatedAt of the version that you have seen";
      throw invalid("REVIEWED_VERSION_REQUIRED", "updatedAt", message);
    }
    const short = await this.shortages(tx, tenantId, sale.items);
    if (short.length > 0) {
      const message = "There is not enough stock";
      throw new ConflictException({ code: "INSUFFICIENT_STOCK", message, errors: short });
    }

    const itemIds = await this.saveItems(tx, tenantId, id, sale.items, await this.removeItems(tx, tenantId, id));
    const posted = await this.stock.post(tx, scope, {
      date,
      document: { type: "sale", id },
      entries: sale.items.map(({ productId, batchId, quantity }, index) => ({
        source: { movementType: "SALE", saleItemId: itemIds[index]! },
        productId,
        batchId,
        quantity: quantity.negated(),
        field: `items.${index}`,
      })),
    });
    // The cost of the goods as they left, for gross profit and for returns (OQ-13).
    await tx.$executeRaw`
      UPDATE sale_items i SET unit_cost = c.cost
      FROM unnest(${itemIds}::uuid[], ${posted.map(({ unitCost }) => unitCost.toFixed())}::numeric[]) AS c(id, cost)
      WHERE i.tenant_id = ${tenantId}::uuid AND i.id = c.id`;

    const invoiceNumber = await this.numbers.next(tx, tenantId, "SALE", year);
    await this.customerLedger.post(tx, scope, {
      customerId,
      date,
      source: { saleId: id },
      amount: grandTotal,
      description: `Invoice ${invoiceNumber}`,
    });
    await tx.sale.update({
      where: { id, tenantId },
      data: {
        ...sale.header,
        // The business is locked, so these are the details of this moment.
        documentType: documentTypeOf(facts),
        bankDetailsId: await this.bankDetails.currentId(tx, tenantId),
        status: "CONFIRMED",
        invoiceNumber,
        financialYearId: year.id,
        outstandingAmount: grandTotal,
        paymentStatus: grandTotal.isZero() ? "PAID" : "UNPAID",
        discountAuthorizedById: exceptional ? userId : null,
        confirmedAt: new Date(),
        confirmedById: userId,
        updatedById: userId,
      },
      select: { id: true },
    });
    if (exceptional) {
      await this.record(tx, id, "authorize-discount", {
        after: {
          effectiveDiscountPercent: effectiveDiscountPercent.toFixed(),
          discountAmount: sale.header.discountAmount.toFixed(),
          grandTotal: grandTotal.toFixed(),
          authorizedById: userId,
        },
      });
    }
    await this.record(tx, id, "confirm", {
      before: { status: "DRAFT", updatedAt: version },
      after: { status: "CONFIRMED", invoiceNumber, grandTotal: grandTotal.toFixed() },
    });
  }

  private async reverse(tx: TenantClient, scope: TenantScope, id: string, reason: string): Promise<void> {
    const { tenantId, userId } = scope;
    const { timezone } = await this.tenants.documentSettings(tx, { lock: true });
    await lockSaleRow(tx, tenantId, id);
    const sale = await tx.sale.findFirst({
      where: { tenantId, id },
      select: {
        status: true,
        invoiceNumber: true,
        financialYearId: true,
        paidAmount: true,
        creditedAmount: true,
        items: { select: { dispatchedQuantity: true } },
        returns: { where: { status: { not: "CANCELLED" } }, select: { id: true }, take: 1 },
      },
    });
    if (!sale) throw notFound();
    if (sale.status !== "CONFIRMED") {
      const message = "Only a confirmed sale can be cancelled";
      throw new ConflictException({ code: "SALE_NOT_CONFIRMED", message });
    }
    if (sale.returns.length > 0) {
      const message = "The sale has a return. Delete it if it is a draft";
      throw new ConflictException({ code: "SALE_HAS_RETURNS", message });
    }
    if (sale.items.some(({ dispatchedQuantity }) => !dispatchedQuantity.isZero())) {
      const message = "The sale has an active dispatch. Cancel its dispatches first";
      throw new ConflictException({ code: "SALE_HAS_DISPATCHES", message });
    }
    // It has no return of its own, so its credit can only come from the return of another invoice.
    if (!sale.paidAmount.isZero() || !sale.creditedAmount.isZero()) {
      const message = "Payments or credits are allocated to the sale. Release them first";
      throw new ConflictException({ code: "SALE_HAS_PAYMENTS", message });
    }
    await this.dates.assertYearOpen(tx, tenantId, sale.financialYearId!);
    // The goods come back and the debt ends today, which must itself be open for posting.
    const date = today(timezone);
    await this.dates.yearForPosting(tx, tenantId, timezone, "date", date);

    await this.stock.reverseSale(tx, scope, { saleId: id, date, reason });
    const description = `Cancelled invoice ${sale.invoiceNumber}`;
    await this.customerLedger.reverseSale(tx, scope, { saleId: id, date, description });
    await tx.sale.update({
      where: { id, tenantId },
      data: {
        status: "CANCELLED",
        outstandingAmount: ZERO,
        paymentStatus: "UNPAID",
        cancelledAt: new Date(),
        cancelledById: userId,
        cancellationReason: reason,
        updatedById: userId,
      },
      select: { id: true },
    });
    await this.record(tx, id, "cancel", {
      before: { status: "CONFIRMED" },
      after: { status: "CANCELLED", reason },
    });
  }

  /**
   * Checks a sale against its customer, products and batches, and calculates every amount.
   *
   * @param draft As it was saved. Whoever changes or confirms it may keep the GST rates that were entered in it.
   */
  private async prepare(
    tx: TenantClient,
    tenantId: string,
    settings: DocumentSettings,
    request: CreateSaleDto,
    pricesIncludeTax: boolean,
    purpose: "document" | "stock",
    draft?: Pick<Values, "items">,
  ) {
    const { customerId, invoiceDate, notes = null } = request;
    const { stateCode, timezone } = settings;
    this.dates.assertNotInFuture(timezone, { invoiceDate });
    if (stateCode === null) throw stateRequired();
    const rateKey = (productId: string, rate: Decimal, treatment: GstTreatment | null) =>
      `${productId}/${rate.toFixed()}/${treatment ?? ""}`;
    // What the draft already has stays, even if this user could not have entered it.
    const savedKeys = (isSaved: (item: Values["items"][number]) => boolean) =>
      new Set(draft?.items.filter(isSaved).map((item) => rateKey(item.productId, item.gstRate, item.gstTreatment)));
    const enteredRates = savedKeys(hasOwnRate);
    // A line at 0% excuses only its reason, and only while the product is at 0% too.
    const zeroRated = savedKeys((item) => item.gstRate.isZero());
    const customer = await this.customers.findActive(tx, tenantId, customerId);
    if (!customer) {
      throw invalid("CUSTOMER_NOT_AVAILABLE", "customerId", "The business has no such active debtor");
    }
    const productIds = request.items.map(({ productId }) => productId);
    const products = await this.products.lock(tx, tenantId, productIds, purpose);
    const batchIds = request.items.flatMap(({ batchId }) => (batchId ? [batchId] : []));
    const batches = await this.batches.lookup(tx, tenantId, batchIds);
    const now = today(timezone);

    const details = request.items.map((item, index) => {
      const field = `items.${index}`;
      const product = products.get(item.productId);
      if (product?.status !== "ACTIVE") {
        throw invalid("PRODUCT_NOT_AVAILABLE", `${field}.productId`, "The business has no such active product");
      }
      const quantity = exact(item.quantity);
      assertQuantityFits(quantity, product.decimalPlaces, product.unitSymbol, `${field}.quantity`);

      const batch = item.batchId ? batches.get(item.batchId) : undefined;
      if (product.trackBatches && !item.batchId) {
        const message = "The product has batch tracking, so pick the batch that is sold";
        throw invalid("BATCH_REQUIRED", `${field}.batchId`, message);
      }
      if (!product.trackBatches && item.batchId) {
        throw invalid("BATCH_NOT_TRACKED", `${field}.batchId`, "The product has no batch tracking");
      }
      if (item.batchId && batch?.productId !== product.id) {
        throw invalid("BATCH_NOT_AVAILABLE", `${field}.batchId`, "The product has no such batch");
      }
      // The expiry date is the last day of use. Today counts, however far back the invoice is dated.
      if (batch?.expiryDate && batch.expiryDate < now) {
        const message = `Batch ${batch.batchNumber} expired on ${batch.expiryDate}`;
        throw invalid("BATCH_EXPIRED", `${field}.batchId`, message);
      }

      const gstRate = exact(item.gstRate ?? product.gstRate);
      const isUsualRate = gstRate.equals(product.gstRate);
      // What is recorded for the product counts. Only without that, or with another rate, does the line say it.
      const usualTreatment = isUsualRate && gstRate.isZero() ? product.gstTreatment : null;
      const entered = usualTreatment ?? item.gstTreatment;
      if (entered && (entered === "TAXABLE") === gstRate.isZero()) {
        const message = "Goods are taxable if they have a GST rate, and only then";
        throw invalid("GST_TREATMENT_MISMATCH", `${field}.gstTreatment`, message);
      }
      const gstTreatment = gstRate.isZero() ? (entered ?? null) : "TAXABLE";
      if (
        !(isUsualRate && (!gstRate.isZero() || gstTreatment === product.gstTreatment)) &&
        !enteredRates.has(rateKey(product.id, gstRate, gstTreatment)) &&
        !(isUsualRate && zeroRated.has(rateKey(product.id, gstRate, gstTreatment))) &&
        !requireTenant().permissions.has(ENTER_GST_RATE)
      ) {
        const message = isUsualRate
          ? "Your role may not say why these goods have no GST. Ask an owner or admin to record it in the product"
          : `Your role may not change the GST rate of ${product.gstRate.toFixed()}%`;
        const errors = [{ field: `${field}.gstRate`, message }];
        throw new ForbiddenException({ code: "GST_RATE_NOT_ALLOWED", message, errors });
      }
      const { sellingPrice } = product;
      // The selling price includes the rate of the product, whatever is charged here.
      const listPrice = onPriceBasis(sellingPrice, product.gstRate, settings.salesPricesIncludeTax, pricesIncludeTax);
      const unitPrice = item.unitPrice === undefined ? listPrice : exact(item.unitPrice);
      const mrp = batch?.mrp ?? product.mrp;
      if (mrp && exceedsMrp(unitPrice, gstRate, pricesIncludeTax, mrp)) {
        const message = `With GST the price would be above the MRP of ${mrp.toFixed()}`;
        throw invalid("PRICE_ABOVE_MRP", `${field}.unitPrice`, message);
      }
      return {
        productId: product.id,
        productName: product.name,
        productCode: product.productCode,
        hsnCode: product.hsnCode,
        unitSymbol: product.unitSymbol,
        batchId: batch?.id ?? null,
        batchNumber: batch?.batchNumber ?? null,
        expiryDate: batch?.expiryDate ? toDate(batch.expiryDate) : null,
        mrp,
        quantity,
        listPrice,
        unitPrice,
        lineDiscountAmount: exact(item.discountAmount ?? 0),
        gstRate,
        gstTreatment,
        listGstRate: exact(product.gstRate),
        listGstTreatment: product.gstRate.isZero() ? product.gstTreatment : null,
      };
    });

    const supplyType = customer.stateCode === stateCode ? "INTRA_STATE" : "INTER_STATE";
    const { lines, totals } = calculateSale(
      supplyType,
      pricesIncludeTax,
      details,
      exact(request.invoiceDiscountAmount ?? 0),
    );
    return {
      header: {
        invoiceDate: toDate(invoiceDate),
        customerId,
        sellerName: settings.name,
        sellerGstin: settings.gstin,
        sellerStateCode: stateCode,
        sellerAddress: settings.address,
        sellerIsCompositionTaxpayer: settings.gstin !== null && settings.isCompositionTaxpayer,
        sellerPhone: settings.phone,
        sellerEmail: settings.email,
        sellerPan: settings.pan,
        sellerDrugLicenceNumbers: settings.drugLicenceNumbers,
        customerName: customer.name,
        customerPhone: customer.phone,
        customerGstin: customer.gstin,
        billingAddress: customer.billingAddress,
        shippingAddress: customer.shippingAddress,
        placeOfSupply: customer.stateCode,
        supplyType,
        pricesIncludeTax,
        notes,
        ...totals,
      } as const,
      items: details.map((item, index) => ({ ...item, ...lines[index]! })),
      // The billing address above also has the city and PIN code, which alone are no address.
      hasStreetAddress: customer.streetAddress !== null,
    };
  }

  /**
   * Every line that asks for more than its batch or product has left after the lines before it. The products
   * must be locked for stock, so that this cannot change before the stock moves.
   */
  private async shortages(tx: TenantClient, tenantId: string, items: Prepared["items"]): Promise<FieldError[]> {
    const left = new Map<string, Decimal>();
    const errors: FieldError[] = [];
    for (const [index, { productId, batchId, quantity }] of items.entries()) {
      const key = `${productId}/${batchId ?? ""}`;
      const available = left.get(key) ?? exact(await this.stock.quantity(tx, tenantId, productId, batchId));
      if (quantity.greaterThan(available)) {
        errors.push({ field: `items.${index}.quantity`, message: `Only ${available.toFixed()} in stock` });
      }
      left.set(key, quantity.greaterThan(available) ? available : available.minus(quantity));
    }
    return errors;
  }

  /** @param ids Of the lines replaced, which keep them as far as there are as many. */
  private async saveItems(
    tx: TenantClient,
    tenantId: string,
    saleId: string,
    items: Prepared["items"],
    ids: string[],
  ): Promise<string[]> {
    const saved = await tx.saleItem.createManyAndReturn({
      data: items.map((item, index) => ({
        ...item,
        dispatchableQuantity: item.quantity,
        id: ids[index],
        tenantId,
        saleId,
        lineNumber: index + 1,
      })),
      select: { id: true, lineNumber: true },
    });
    return saved.sort((a, b) => a.lineNumber - b.lineNumber).map(({ id }) => id);
  }

  private async removeItems(tx: TenantClient, tenantId: string, saleId: string): Promise<string[]> {
    const where = { tenantId, saleId };
    const items = await tx.saleItem.findMany({ where, select: { id: true }, orderBy: { lineNumber: "asc" } });
    await tx.saleItem.deleteMany({ where });
    return items.map(({ id }) => id);
  }

  private async find(tx: TenantClient, tenantId: string, id: string): Promise<SaleDetails> {
    const row = await tx.sale.findFirst({
      where: { tenantId, id },
      select: {
        ...SALE,
        ...SELLER,
        // The cost reveals the margin (AD-27).
        items: { select: { ...ITEM, unitCost: mayViewCost() }, orderBy: { lineNumber: "asc" } },
      },
    });
    if (!row) throw notFound();
    const { items, ...sale } = row;
    return {
      ...viewSale(sale, items),
      items: items.map(({ expiryDate, ...item }) => ({ ...item, expiryDate: expiryDate && fromDate(expiryDate) })),
    };
  }

  private async lockDraft(tx: TenantClient, tenantId: string, id: string): Promise<Values> {
    await lockSaleRow(tx, tenantId, id);
    const row = await tx.sale.findFirst({ where: { tenantId, id }, select: { ...VALUES, status: true } });
    if (!row) throw notFound();
    const { status, ...values } = row;
    if (status !== "DRAFT") throw notDraft("SALE_NOT_DRAFT", "sale");
    return values;
  }

  /** The draft with what would stop its confirmation, which does not prevent saving. */
  private async saved(tx: TenantClient, tenantId: string, id: string): Promise<SavedSale> {
    const sale = await this.find(tx, tenantId, id);
    const warnings: FieldError[] = [];
    if (sale.status !== "DRAFT") return { sale, warnings };
    // Information only: a draft reserves nothing, and confirmation checks again.
    for (const [index, { productId, batchId, quantity }] of sale.items.entries()) {
      const available = await this.stock.quantity(tx, tenantId, productId, batchId);
      if (quantity.greaterThan(available)) {
        warnings.push({ field: `items.${index}.quantity`, message: `Only ${available.toFixed()} in stock` });
      }
    }
    if (isExceptionalDiscount(sale.effectiveDiscountPercent)) {
      const message = `The discount is ${sale.effectiveDiscountPercent.toFixed()}%, so an owner or admin must confirm`;
      warnings.push({ field: "invoiceDiscountAmount", message });
    }
    for (const message of await this.gstWarnings(tx, tenantId, sale)) warnings.push({ field: "items", message });
    return { sale, warnings };
  }

  /**
   * What is wrong or missing for GST if this draft is confirmed now. It looks at the business, the customer and the
   * products of today, as the confirmation does, because the draft keeps those of the last time that it was changed.
   */
  private async gstWarnings(tx: TenantClient, tenantId: string, sale: SaleDetails): Promise<string[]> {
    const settings = await this.tenants.documentSettings(tx, { lock: false });
    const customer = await this.customers.findForDocument(tx, tenantId, sale.customerId);
    const products = await this.products.find(
      tx,
      tenantId,
      sale.items.map(({ productId }) => productId),
    );
    const lines = sale.items.map((item) => {
      const { productId, productName, hsnCode, gstRate } = item;
      const product = products.get(productId);
      const usual = product?.gstRate.isZero() ? product.gstTreatment : null;
      return {
        gstRate,
        gstTreatment: gstRate.isZero() ? (usual ?? enteredTreatment(item)) : "TAXABLE",
        hsnCode: product ? product.hsnCode : hsnCode,
        productName: product?.name ?? productName,
      };
    });
    const facts = {
      customerGstin: customer?.gstin ?? null,
      billingAddress: customer?.billingAddress ?? null,
      taxableAmount: sale.taxableAmount,
    };

    const warnings: string[] = [];
    const invoice = invoiceFacts(settings, facts, lines);
    const refusal = gstRefusal(settings, sale.totalTax) ?? classificationRefusal(invoice);
    if (refusal) warnings.push(refusal.message);
    const missing = missingDetails(invoice);
    if (missing.length > 0) {
      const [last, ...others] = missing.toReversed();
      const list = others.length > 0 ? `${others.toReversed().join(", ")} and ${last}` : last;
      warnings.push(`The GST rules also ask for ${list} on this invoice`);
    }
    return warnings;
  }

  private async record(
    tx: TenantClient,
    entityId: string,
    action: string,
    { before, after }: { before?: object; after?: object },
  ): Promise<void> {
    await this.audit.record(tx, {
      action: `sale.${action}`,
      entityType: "sale",
      entityId,
      before: before && json(before),
      after: after && json(after),
    });
  }
}

/** Whether a rate was entered for the line that is not that of its product. */
const hasOwnRate = ({ gstRate, listGstRate }: { gstRate: Decimal; listGstRate: Decimal | null }): boolean =>
  listGstRate !== null && !exact(gstRate).equals(listGstRate);

/** The reason for no GST that was entered on the line itself, and not copied from its product. */
const enteredTreatment = ({
  gstRate,
  gstTreatment,
  listGstTreatment,
}: {
  gstRate: Decimal;
  gstTreatment: GstTreatment | null;
  listGstTreatment: GstTreatment | null;
}): GstTreatment | null => (exact(gstRate).isZero() && gstTreatment !== listGstTreatment ? gstTreatment : null);

/** A saved draft in the form of a request, to be checked and calculated like a new one. */
const asRequest = ({
  customerId,
  invoiceDate,
  notes,
  invoiceDiscountAmount,
  items,
}: Omit<Values, "updatedAt" | "isCounterSale">): CreateSaleDto => ({
  customerId,
  invoiceDate: fromDate(invoiceDate),
  notes,
  invoiceDiscountAmount: invoiceDiscountAmount.toFixed(),
  items: items.map((item) => ({
    productId: item.productId,
    batchId: item.batchId,
    quantity: item.quantity.toFixed(),
    unitPrice: item.unitPrice.toFixed(),
    discountAmount: item.lineDiscountAmount.toFixed(),
    // Otherwise the rate of the product counts, also after it changed.
    ...(hasOwnRate(item) && { gstRate: item.gstRate.toFixed() }),
    // Likewise the reason of the product, which may have been corrected or withdrawn.
    ...(enteredTreatment(item) && { gstTreatment: enteredTreatment(item)! }),
  })),
});

/** What the audit log keeps of a draft, and what decides whether it has changed. */
function snapshot(sale: Values | Prepared) {
  const { header, items } = "header" in sale ? sale : { header: sale, items: sale.items };
  const request = asRequest({ ...header, items });
  return {
    ...request,
    // Also a copied reason, so that saving a draft takes over what its product says now.
    items: request.items.map((line, index) => ({ ...line, gstTreatment: items[index]!.gstTreatment })),
    supplyType: header.supplyType,
    taxableAmount: header.taxableAmount.toFixed(),
    totalTax: header.totalTax.toFixed(),
    grandTotal: header.grandTotal.toFixed(),
    effectiveDiscountPercent: header.effectiveDiscountPercent.toFixed(),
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

function viewSale<Row extends { invoiceDate: Date; status: string }>(
  { invoiceDate, ...sale }: Row,
  items: Parameters<typeof dispatchStatus>[0],
) {
  return {
    ...sale,
    invoiceDate: fromDate(invoiceDate),
    dispatchStatus: sale.status === "CONFIRMED" ? dispatchStatus(items) : null,
  };
}

/** The same rule as `dispatchStatus`, as a filter. */
function whereDispatched(tx: TenantClient, status: DispatchState): Prisma.SaleWhereInput {
  const open = { dispatchedQuantity: { lt: tx.saleItem.fields.dispatchableQuantity } };
  const some: Prisma.SaleWhereInput = { items: { some: { dispatchedQuantity: { gt: 0 } } } };
  const where: Record<DispatchState, Prisma.SaleWhereInput> = {
    PENDING: { items: { every: { dispatchedQuantity: 0 } } },
    PARTIALLY_DISPATCHED: { AND: [some, { items: { some: open } }] },
    FULLY_DISPATCHED: { AND: [some, { items: { none: open } }] },
  };
  return { status: "CONFIRMED", ...where[status] };
}

/** What the business asks every customer at the counter for. It applies whatever the amount, unlike the GST rules. */
function assertCounterDetails({
  header,
  hasStreetAddress,
}: {
  header: { customerPhone: string | null };
  hasStreetAddress: boolean;
}): void {
  const errors = [
    ...(header.customerPhone && MOBILE.test(header.customerPhone)
      ? []
      : [{ field: "customerId", message: "The debtor has no mobile number" }]),
    ...(hasStreetAddress ? [] : [{ field: "customerId", message: "The debtor has no address" }]),
  ];
  if (errors.length === 0) return;
  const message = "A counter sale needs the name, mobile number and address of the customer. Add them to the debtor";
  throw new ConflictException({ code: "COUNTER_DETAILS_REQUIRED", message, errors });
}

function stateRequired(): ConflictException {
  const message = "Enter the state of the business first. It decides which GST applies";
  return new ConflictException({ code: "BUSINESS_STATE_REQUIRED", message });
}

const invoiceFacts = (
  { gstin, address, isCompositionTaxpayer }: DocumentSettings,
  sale: { customerGstin: string | null; billingAddress: string | null; taxableAmount: Decimal },
  lines: InvoiceFacts["lines"],
): InvoiceFacts => ({
  seller: { gstin, address, isCompositionTaxpayer },
  customer: { gstin: sale.customerGstin, address: sale.billingAddress },
  taxableAmount: sale.taxableAmount,
  lines,
});

const outdated = (message: string) => new ConflictException({ code: "SALE_OUTDATED", message });

const notFound = () => new NotFoundException({ code: "SALE_NOT_FOUND", message: "Sale not found" });
