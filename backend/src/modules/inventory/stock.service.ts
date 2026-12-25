import { Injectable, NotFoundException } from "@nestjs/common";
import { type BusinessDate, addDays, fromDate, toDate, today } from "../../common/business-date.ts";
import type { Decimal } from "../../common/decimal.ts";
import { invalid } from "../../common/errors.ts";
import { type TenantClient, TenantDatabase } from "../../database/tenant-database.ts";
import { containsText } from "../../database/text-filter.ts";
import { Prisma } from "../../generated/prisma/client.ts";
import type { RecordStatus, StockMovementType } from "../../generated/prisma/enums.ts";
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

export interface Movement {
  id: string;
  movementType: StockMovementType;
  movementDate: BusinessDate;
  quantity: Decimal;
  previousQuantity: Decimal;
  newQuantity: Decimal;
  batch: { id: string; batchNumber: string } | null;
  source: { type: string; id: string; number: string | null; itemId: string } | null;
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
  // The documents of other modules, only for their number and ID (AD-37).
  purchaseItem: { select: { id: true, purchase: { select: { id: true, purchaseNumber: true } } } },
  purchaseReturnItem: { select: { id: true, purchaseReturn: { select: { id: true, returnNumber: true } } } },
  stockAdjustment: { select: { id: true, adjustmentNumber: true } },
} satisfies Prisma.StockMovementSelect;

type MovementRow = Prisma.StockMovementGetPayload<{ select: typeof MOVEMENT }> &
  Pick<Movement, "unitCost" | "averageCost">;

function viewMovement(row: MovementRow): Movement {
  const { purchaseItem, purchaseReturnItem, stockAdjustment, movementDate, ...movement } = row;
  let source: Movement["source"] = null;
  if (purchaseItem) {
    const { id, purchaseNumber } = purchaseItem.purchase;
    source = { type: "purchase", id, number: purchaseNumber, itemId: purchaseItem.id };
  } else if (purchaseReturnItem) {
    const { id, returnNumber } = purchaseReturnItem.purchaseReturn;
    source = { type: "purchase_return", id, number: returnNumber, itemId: purchaseReturnItem.id };
  } else if (stockAdjustment) {
    const { id, adjustmentNumber } = stockAdjustment;
    source = { type: "stock_adjustment", id, number: adjustmentNumber, itemId: id };
  }
  return { ...movement, movementDate: fromDate(movementDate), source };
}
