import { Injectable, NotFoundException } from "@nestjs/common";
import { type BusinessDate, addDays, fromDate, toDate, today } from "../../common/business-date.ts";
import { requireTenant } from "../../common/context/request-context.ts";
import { type Decimal, ZERO } from "../../common/decimal.ts";
import { invalid } from "../../common/errors.ts";
import { type TenantClient, TenantDatabase } from "../../database/tenant-database.ts";
import { containsText } from "../../database/text-filter.ts";
import { Prisma } from "../../generated/prisma/client.ts";
import type { RecordStatus, StockMovementType } from "../../generated/prisma/enums.ts";
import type { PermissionCode } from "../access/index.ts";
import { TenantsService } from "../tenants/index.ts";
import { mayViewCost } from "./cost-visibility.ts";
import type {
  Availability,
  BatchQueryDto,
  BatchStatus,
  ExpiringStockQueryDto,
  MovementQueryDto,
  StockQueryDto,
  StockStatusQueryDto,
} from "./dto/stock-query.dto.ts";

export interface Page<Row> {
  rows: Row[];
  total: number;
}

export interface BatchStock {
  id: string;
  batchNumber: string;
  expiryDate: BusinessDate | null;
  quantity: Decimal;
}

export interface StockStatus {
  productId: string;
  productCode: string;
  name: string;
  unit: string;
  status: RecordStatus;
  trackBatches: boolean;
  quantity: Decimal;
  expiredQuantity: Decimal;
  /** Without expired stock, which cannot be sold. */
  availableQuantity: Decimal;
  /** Only if the request says how many days count. */
  nearExpiryQuantity: Decimal | null;
  minimumStockLevel: Decimal | null;
  availability: Availability;
  /** Those with stock, the first to expire first. */
  batches: BatchStock[];
}

export interface ReorderLine {
  productId: string;
  productCode: string;
  name: string;
  unit: string;
  availableQuantity: Decimal;
  minimumStockLevel: Decimal;
  /** What is missing to the minimum. How much to order is not decided by the system. */
  shortageQuantity: Decimal;
}

export interface StockValue {
  productId: string;
  productCode: string;
  name: string;
  unit: string;
  quantity: Decimal;
  averageCost: Decimal;
  stockValue: Decimal;
}

export interface Batch extends BatchStock {
  product: { id: string; productCode: string; name: string; unit: string };
  mrp: Decimal | null;
  status: BatchStatus;
  /** Negative once expired. */
  daysToExpiry: number | null;
}

/** What is in stock of a product, in one batch or without one. */
export interface StockLot {
  /** Null for a product without batch tracking. */
  batchId: string | null;
  batchNumber: string | null;
  expiryDate: BusinessDate | null;
  quantity: Decimal;
  /** Of the batch, or else of the product. */
  mrp: Decimal | null;
  /**
   * What the latest goods cost for one unit, before GST and discounts: the price on the purchase bill, or the cost of
   * opening stock. Null if neither is known, and absent for users who may not see costs.
   */
  purchaseRate?: Decimal | null;
}

export interface StockDetails {
  productId: string;
  productCode: string;
  name: string;
  unit: string;
  /** The brand. */
  manufacturer: string | null;
  hsnCode: string | null;
  gstRate: Decimal;
  trackBatches: boolean;
  /** The first to expire first, at most {@link MAX_LOTS}. */
  lots: StockLot[];
  totalLots: number;
}

const MAX_LOTS = 20;

/** Whom the document of a movement is about. */
export interface MovementParty {
  kind: "customer" | "supplier";
  name: string;
}

export interface Movement {
  id: string;
  movementType: StockMovementType;
  movementDate: BusinessDate;
  quantity: Decimal;
  previousQuantity: Decimal;
  newQuantity: Decimal;
  batch: { id: string; batchNumber: string } | null;
  /** The document. For a reversal, that of the movement it takes back. */
  source: { type: string; id: string; number: string | null; itemId: string } | null;
  /** As the document names them. Null if there is none, or if the user may not see them. */
  party: MovementParty | null;
  reason: string | null;
  createdAt: Date;
  createdById: string;
  unitCost?: Decimal;
  averageCost?: Decimal;
}

/** Stock per product, with the expired part. An expiry date is the last day on which goods may be used. */
const productStock = (tenantId: string, now: BusinessDate, withinDays = 0) => Prisma.sql`
  SELECT p.id, p.product_code, p.barcode, p.name, p.category_id, p.status, p.track_batches, p.minimum_stock_level, u.symbol,
    coalesce(s.quantity, 0) AS quantity, coalesce(s.expired, 0) AS expired,
    coalesce(s.quantity, 0) - coalesce(s.expired, 0) AS available, coalesce(s.near_expiry, 0) AS near_expiry
  FROM products p
  JOIN units u ON u.tenant_id = p.tenant_id AND u.id = p.unit_id
  LEFT JOIN (
    SELECT i.product_id, sum(i.quantity) AS quantity,
      sum(i.quantity) FILTER (WHERE b.expiry_date < ${now}::date) AS expired,
      sum(i.quantity) FILTER (WHERE b.expiry_date BETWEEN ${now}::date AND ${addDays(now, withinDays)}::date) AS near_expiry
    FROM inventory i
    LEFT JOIN product_batches b ON b.tenant_id = i.tenant_id AND b.id = i.batch_id
    WHERE i.tenant_id = ${tenantId}::uuid GROUP BY i.product_id
  ) s ON s.product_id = p.id
  WHERE p.tenant_id = ${tenantId}::uuid`;

const AVAILABILITY = Prisma.sql`
  CASE WHEN available <= 0 THEN 'OUT_OF_STOCK' WHEN available <= minimum_stock_level THEN 'LOW_STOCK' ELSE 'IN_STOCK' END`;

/** At or below the minimum, including none at all. A product without a minimum is never low. */
const LOW = Prisma.sql`status = 'ACTIVE' AND available <= minimum_stock_level`;

const EVERYTHING = Prisma.sql`TRUE`;

/** The condition of a list of products. It finds the same as the list of the catalog. */
function matching({ search, categoryId }: StockQueryDto): Prisma.Sql {
  const text = search && pattern(search);
  return Prisma.sql`${categoryId ? Prisma.sql`category_id = ${categoryId}::uuid` : EVERYTHING}
    AND ${text ? Prisma.sql`(name ILIKE ${text} OR product_code ILIKE ${text} OR barcode ILIKE ${text})` : EVERYTHING}`;
}

/** What is in stock, and why. Only reads. */
@Injectable()
export class StockService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly tenants: TenantsService,
  ) {}

  async status(query: StockStatusQueryDto): Promise<Page<StockStatus>> {
    const { status, availability } = query;
    return this.listStatus(
      query,
      Prisma.sql`${status ? Prisma.sql`status = ${status}::"RecordStatus"` : EVERYTHING}
        AND ${availability ? Prisma.sql`${AVAILABILITY} = ${availability}` : EVERYTHING}`,
    );
  }

  async lowStock(query: StockQueryDto): Promise<Page<StockStatus>> {
    return this.listStatus(query, LOW);
  }

  async reorder(query: StockQueryDto): Promise<Page<ReorderLine>> {
    return this.read(async (tx, tenantId, now) => {
      const stock = productStock(tenantId, now);
      const where = Prisma.sql`${matching(query)} AND ${LOW}`;
      const rows = await tx.$queryRaw<ReorderLine[]>`
        SELECT id AS "productId", product_code AS "productCode", name, symbol AS unit,
          available AS "availableQuantity", minimum_stock_level AS "minimumStockLevel",
          minimum_stock_level - available AS "shortageQuantity"
        FROM (${stock}) stock WHERE ${where} ${page(query)}`;
      return { rows, total: await count(tx, stock, where) };
    });
  }

  /** Stock at its average cost. The caller must have the permission to see costs. */
  async valuation(query: StockQueryDto): Promise<Page<StockValue> & { totalValue: Decimal }> {
    return this.read(async (tx, tenantId, now) => {
      // Rounded per product, so that the total is the sum of what is shown.
      const valued = Prisma.sql`
        SELECT stock.*, latest.average_cost, round(quantity * latest.average_cost, 2) AS value
        FROM (${productStock(tenantId, now)}) stock
        CROSS JOIN LATERAL (
          SELECT average_cost FROM stock_movements
          WHERE tenant_id = ${tenantId}::uuid AND product_id = stock.id
          ORDER BY posting_seq DESC LIMIT 1
        ) latest
        WHERE quantity > 0`;
      const where = matching(query);
      const rows = await tx.$queryRaw<StockValue[]>`
        SELECT id AS "productId", product_code AS "productCode", name, symbol AS unit, quantity,
          average_cost AS "averageCost", value AS "stockValue"
        FROM (${valued}) stock WHERE ${where} ${page(query)}`;
      const [sum] = await tx.$queryRaw<{ total: bigint; value: Decimal }[]>`
        SELECT count(*) AS total, coalesce(sum(value), 0) AS value FROM (${valued}) stock WHERE ${where}`;
      if (!sum) throw new Error("No total");
      return { rows, total: Number(sum.total), totalValue: sum.value };
    });
  }

  async details(productId: string, batchId?: string): Promise<StockDetails> {
    return this.database.run(async (tx, { tenantId }) => {
      const product = await tx.product.findFirst({
        where: { tenantId, id: productId },
        select: {
          productCode: true,
          name: true,
          hsnCode: true,
          gstRate: true,
          mrp: true,
          trackBatches: true,
          unit: { select: { symbol: true } },
          brand: { select: { name: true } },
        },
      });
      if (!product) throw new NotFoundException({ code: "PRODUCT_NOT_FOUND", message: "Product not found" });
      const { unit, brand, mrp, ...rest } = product;
      const batches = product.trackBatches ? await this.lotsOf(tx, tenantId, productId, batchId) : undefined;
      if (batchId && !batches?.total) {
        throw new NotFoundException({ code: "BATCH_NOT_FOUND", message: "Batch not found" });
      }
      const balance = await tx.inventory.findFirst({
        where: { tenantId, productId, batchId: null },
        select: { quantity: true },
      });
      const whole = { batchId: null, batchNumber: null, expiryDate: null, quantity: balance?.quantity ?? ZERO, mrp };
      const lots: StockLot[] = batches ? batches.rows.map((lot) => ({ ...lot, mrp: lot.mrp ?? mrp })) : [whole];
      if (mayViewCost()) {
        const rates = await this.purchaseRates(tx, tenantId, productId);
        for (const lot of lots) lot.purchaseRate = rates.get(lot.batchId) ?? null;
      }
      return {
        productId,
        ...rest,
        unit: unit.symbol,
        manufacturer: brand?.name ?? null,
        lots,
        totalLots: batches?.total ?? 1,
      };
    });
  }

  private async lotsOf(tx: TenantClient, tenantId: string, productId: string, batchId?: string) {
    const where: Prisma.ProductBatchWhereInput = {
      tenantId,
      productId,
      ...(batchId ? { id: batchId } : { inventory: { some: { quantity: { gt: 0 } } } }),
    };
    const rows = await tx.productBatch.findMany({
      where,
      select: { id: true, batchNumber: true, expiryDate: true, mrp: true, inventory: { select: { quantity: true } } },
      orderBy: [{ expiryDate: { sort: "asc", nulls: "last" } }, { id: "asc" }],
      take: MAX_LOTS,
    });
    return {
      rows: rows.map(({ id, expiryDate, inventory, ...batch }) => ({
        ...batch,
        batchId: id,
        expiryDate: expiryDate && fromDate(expiryDate),
        quantity: inventory[0]?.quantity ?? ZERO,
      })),
      total: await tx.productBatch.count({ where }),
    };
  }

  /**
   * By batch, or null for stock without one. Of the latest goods that came in: by the date of their document, and on
   * one date by when it was entered. Correcting an older bill changes its price, and does not make it the latest.
   */
  private async purchaseRates(
    tx: TenantClient,
    tenantId: string,
    productId: string,
  ): Promise<Map<string | null, Decimal>> {
    const rows = await tx.$queryRaw<{ batchId: string | null; rate: Decimal }[]>`
      SELECT DISTINCT ON (batch_id) batch_id AS "batchId", rate FROM (
        SELECT i.batch_id, i.unit_price AS rate, p.purchase_date AS date, p.created_at, i.line_number AS line
        FROM purchase_items i JOIN purchases p ON p.tenant_id = i.tenant_id AND p.id = i.purchase_id
        WHERE i.tenant_id = ${tenantId}::uuid AND i.product_id = ${productId}::uuid
          AND p.status = 'CONFIRMED' AND i.quantity > 0
        UNION ALL
        SELECT batch_id, unit_cost, movement_date, created_at, 0 FROM stock_movements
        WHERE tenant_id = ${tenantId}::uuid AND product_id = ${productId}::uuid AND movement_type = 'OPENING_STOCK'
      ) goods
      ORDER BY batch_id, date DESC, created_at DESC, line DESC`;
    return new Map(rows.map(({ batchId, rate }) => [batchId, rate]));
  }

  /** The history of one product, the latest first. */
  async movements(productId: string, query: MovementQueryDto): Promise<Page<Movement>> {
    const { batchId, movementType, dateFrom, dateTo } = query;
    return this.database.run(async (tx, { tenantId }) => {
      const product = await tx.product.findFirst({ where: { tenantId, id: productId }, select: { id: true } });
      if (!product) throw new NotFoundException({ code: "PRODUCT_NOT_FOUND", message: "Product not found" });
      const where: Prisma.StockMovementWhereInput = {
        tenantId,
        productId,
        batchId,
        movementType,
        movementDate: { gte: dateFrom && toDate(dateFrom), lte: dateTo && toDate(dateTo) },
      };
      const costs = mayViewCost();
      const rows = await tx.stockMovement.findMany({
        where,
        select: { ...MOVEMENT, unitCost: costs, averageCost: costs },
        orderBy: { postingSeq: "desc" },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      });
      return { rows: rows.map(viewMovement), total: await tx.stockMovement.count({ where }) };
    });
  }

  async batches(query: BatchQueryDto): Promise<Page<Batch>> {
    const { productId, status, inStock, withinDays, search } = query;
    if (status === "NEAR_EXPIRY" && withinDays === undefined) {
      throw invalid("WITHIN_DAYS_REQUIRED", "withinDays", "NEAR_EXPIRY needs withinDays");
    }
    return this.listBatches(query, [
      productId && Prisma.sql`product_id = ${productId}::uuid`,
      status && Prisma.sql`status = ${status}`,
      inStock !== undefined && (inStock ? Prisma.sql`quantity > 0` : Prisma.sql`quantity = 0`),
      search && Prisma.sql`batch_number ILIKE ${pattern(search)}`,
    ]);
  }

  /** Batches with stock that have expired, or will within the given days. */
  async expiring(query: ExpiringStockQueryDto): Promise<Page<Batch>> {
    return this.listBatches(query, [
      Prisma.sql`status IN ('EXPIRED', 'NEAR_EXPIRY')`,
      query.productId && Prisma.sql`product_id = ${query.productId}::uuid`,
    ]);
  }

  async batch(id: string): Promise<Batch> {
    const { rows } = await this.listBatches({ page: 1, pageSize: 1 }, [Prisma.sql`id = ${id}::uuid`]);
    if (!rows[0]) throw new NotFoundException({ code: "BATCH_NOT_FOUND", message: "Batch not found" });
    return rows[0];
  }

  private async listStatus(
    query: StockQueryDto & { withinDays?: number },
    condition: Prisma.Sql,
  ): Promise<Page<StockStatus>> {
    return this.read(async (tx, tenantId, now) => {
      const { withinDays } = query;
      const stock = productStock(tenantId, now, withinDays);
      const where = Prisma.sql`${matching(query)} AND ${condition}`;
      const rows = await tx.$queryRaw<Omit<StockStatus, "batches">[]>`
        SELECT id AS "productId", product_code AS "productCode", name, symbol AS unit, status::text AS status,
          track_batches AS "trackBatches", quantity, expired AS "expiredQuantity", available AS "availableQuantity",
          ${withinDays === undefined ? Prisma.sql`NULL` : Prisma.sql`near_expiry`} AS "nearExpiryQuantity",
          minimum_stock_level AS "minimumStockLevel", ${AVAILABILITY} AS availability
        FROM (${stock}) stock WHERE ${where} ${page(query)}`;

      const tracked = rows.filter(({ trackBatches }) => trackBatches).map(({ productId }) => productId);
      const balances = await tx.inventory.findMany({
        where: { tenantId, productId: { in: tracked }, quantity: { gt: 0 }, batchId: { not: null } },
        select: {
          productId: true,
          quantity: true,
          batch: { select: { id: true, batchNumber: true, expiryDate: true } },
        },
        orderBy: [{ batch: { expiryDate: { sort: "asc", nulls: "last" } } }, { id: "asc" }],
      });
      const batches = new Map<string, BatchStock[]>();
      for (const { productId, quantity, batch } of balances) {
        if (!batch) continue;
        const { expiryDate, ...rest } = batch;
        const entry = { ...rest, expiryDate: expiryDate && fromDate(expiryDate), quantity };
        batches.set(productId, [...(batches.get(productId) ?? []), entry]);
      }
      return {
        rows: rows.map((row) => ({ ...row, batches: batches.get(row.productId) ?? [] })),
        total: await count(tx, stock, where),
      };
    });
  }

  private async listBatches(
    query: { page: number; pageSize: number; withinDays?: number },
    filters: (Prisma.Sql | false | "" | undefined)[],
  ): Promise<Page<Batch>> {
    return this.read(async (tx, tenantId, now) => {
      const near =
        query.withinDays === undefined
          ? Prisma.sql`FALSE`
          : Prisma.sql`b.expiry_date <= ${addDays(now, query.withinDays)}::date`;
      const batches = Prisma.sql`
        SELECT b.id, b.product_id, b.batch_number, b.expiry_date, b.mrp, coalesce(i.quantity, 0) AS quantity,
          b.expiry_date - ${now}::date AS days_to_expiry, p.product_code, p.name, u.symbol,
          CASE WHEN coalesce(i.quantity, 0) = 0 THEN 'DEPLETED' WHEN b.expiry_date < ${now}::date THEN 'EXPIRED'
            WHEN ${near} THEN 'NEAR_EXPIRY' ELSE 'AVAILABLE' END AS status
        FROM product_batches b
        JOIN products p ON p.tenant_id = b.tenant_id AND p.id = b.product_id
        JOIN units u ON u.tenant_id = p.tenant_id AND u.id = p.unit_id
        LEFT JOIN inventory i ON i.tenant_id = b.tenant_id AND i.product_id = b.product_id AND i.batch_id = b.id
        WHERE b.tenant_id = ${tenantId}::uuid`;
      const where = Prisma.join([EVERYTHING, ...filters.filter((filter) => filter instanceof Prisma.Sql)], " AND ");
      const rows = await tx.$queryRaw<(Omit<Batch, "product" | "expiryDate"> & BatchColumns)[]>`
        SELECT id, batch_number AS "batchNumber", expiry_date AS "expiryDate", mrp, quantity, status,
          days_to_expiry AS "daysToExpiry", product_id AS "productId", product_code AS "productCode", name, symbol AS unit
        FROM (${batches}) batches WHERE ${where}
        ORDER BY expiry_date NULLS LAST, id LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`;
      return {
        rows: rows.map(({ productId, productCode, name, unit, expiryDate, ...row }) => ({
          ...row,
          expiryDate: expiryDate && fromDate(expiryDate),
          product: { id: productId, productCode, name, unit },
        })),
        total: await count(tx, batches, where),
      };
    });
  }

  private async read<T>(work: (tx: TenantClient, tenantId: string, now: BusinessDate) => Promise<T>): Promise<T> {
    return this.database.run(async (tx, { tenantId }) => {
      const { timezone } = await this.tenants.documentSettings(tx, { lock: false });
      return work(tx, tenantId, today(timezone));
    });
  }
}

interface BatchColumns {
  productId: string;
  productCode: string;
  name: string;
  unit: string;
  expiryDate: Date | null;
}

const pattern = (search: string) => `%${containsText(search).contains}%`;

/** `sortBy` and `sortOrder` come from fixed lists, but only these texts ever become SQL. */
function page({ sortBy, sortOrder, page, pageSize }: StockQueryDto): Prisma.Sql {
  const column = sortBy === "name" ? Prisma.sql`name` : Prisma.sql`product_code`;
  const order = sortOrder === "desc" ? Prisma.sql`DESC` : Prisma.sql`ASC`;
  return Prisma.sql`ORDER BY ${column} ${order}, id ${order} LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;
}

async function count(tx: TenantClient, rows: Prisma.Sql, where: Prisma.Sql): Promise<number> {
  const [result] = await tx.$queryRaw<{ total: bigint }[]>`SELECT count(*) AS total FROM (${rows}) r WHERE ${where}`;
  return Number(result?.total ?? 0);
}

// The documents of other modules, only for their number and ID, and whom they are about (AD-37).
const PURCHASE_ITEM = {
  select: { id: true, purchase: { select: { id: true, purchaseNumber: true, supplierName: true } } },
} satisfies Prisma.StockMovement$purchaseItemArgs;
const DOCUMENTS = {
  purchaseItem: PURCHASE_ITEM,
  purchaseCorrectionLine: { select: { purchaseItem: PURCHASE_ITEM } },
  purchaseReturnItem: {
    select: {
      id: true,
      purchaseReturn: { select: { id: true, returnNumber: true, purchase: { select: { supplierName: true } } } },
    },
  },
  saleItem: { select: { id: true, sale: { select: { id: true, invoiceNumber: true, customerName: true } } } },
  salesReturnItem: {
    select: {
      id: true,
      salesReturn: { select: { id: true, returnNumber: true, sale: { select: { customerName: true } } } },
    },
  },
  stockAdjustment: { select: { id: true, adjustmentNumber: true } },
} satisfies Prisma.StockMovementSelect;

const MOVEMENT = {
  id: true,
  movementType: true,
  movementDate: true,
  quantity: true,
  previousQuantity: true,
  newQuantity: true,
  batch: { select: { id: true, batchNumber: true } },
  reason: true,
  createdAt: true,
  createdById: true,
  ...DOCUMENTS,
  reversesMovement: { select: DOCUMENTS },
} satisfies Prisma.StockMovementSelect;

type DocumentRow = Prisma.StockMovementGetPayload<{ select: typeof DOCUMENTS }>;
type MovementRow = Prisma.StockMovementGetPayload<{ select: typeof MOVEMENT }> &
  Pick<Movement, "unitCost" | "averageCost">;

function viewMovement(row: MovementRow): Movement {
  const { purchaseItem, purchaseCorrectionLine, purchaseReturnItem, saleItem, salesReturnItem, ...rest } = row;
  const { stockAdjustment, movementDate, reversesMovement, ...movement } = rest;
  const purchased = { purchaseItem, purchaseCorrectionLine, purchaseReturnItem };
  const own = { ...purchased, saleItem, salesReturnItem, stockAdjustment };
  const { source, party } = documentOf(reversesMovement ?? own);
  const visible = party && PARTY_VIEWERS[party.kind].some((code) => requireTenant().permissions.has(code));
  return { ...movement, movementDate: fromDate(movementDate), source, party: visible ? party : null };
}

/** Whoever sees the records or the documents of these parties also sees their names. */
const PARTY_VIEWERS: Record<MovementParty["kind"], readonly PermissionCode[]> = {
  supplier: ["suppliers:view", "purchases:view"],
  customer: ["customers:view", "sales:view"],
};

function documentOf(row: DocumentRow): Pick<Movement, "source" | "party"> {
  const { purchaseReturnItem, saleItem, salesReturnItem, stockAdjustment } = row;
  const purchaseItem = row.purchaseItem ?? row.purchaseCorrectionLine?.purchaseItem;
  if (purchaseItem) {
    const { id, purchaseNumber: number, supplierName: name } = purchaseItem.purchase;
    return { source: { type: "purchase", id, number, itemId: purchaseItem.id }, party: { kind: "supplier", name } };
  }
  if (purchaseReturnItem) {
    const { id, returnNumber: number, purchase } = purchaseReturnItem.purchaseReturn;
    return {
      source: { type: "purchase_return", id, number, itemId: purchaseReturnItem.id },
      party: { kind: "supplier", name: purchase.supplierName },
    };
  }
  if (saleItem) {
    const { id, invoiceNumber: number, customerName: name } = saleItem.sale;
    return { source: { type: "sale", id, number, itemId: saleItem.id }, party: { kind: "customer", name } };
  }
  if (salesReturnItem) {
    const { id, returnNumber: number, sale } = salesReturnItem.salesReturn;
    return {
      source: { type: "sales_return", id, number, itemId: salesReturnItem.id },
      party: { kind: "customer", name: sale.customerName },
    };
  }
  if (!stockAdjustment) return { source: null, party: null };
  const { id, adjustmentNumber: number } = stockAdjustment;
  return { source: { type: "stock_adjustment", id, number, itemId: id }, party: null };
}
