import { BadRequestException, ConflictException, ForbiddenException, Injectable } from "@nestjs/common";
import { requireTenant } from "../../common/context/request-context.ts";
import type { TenantClient } from "../../database/tenant-database.ts";
import { Prisma } from "../../generated/prisma/client.ts";
import type { GstTreatment } from "../../generated/prisma/enums.ts";
import type { PermissionCode } from "../access/index.ts";
import type { AuditValues, ChangedValues } from "../audit/index.ts";
import type { ListProductsDto } from "./dto/list-query.dto.ts";
import type { CreateProductDto, UpdateProductDto } from "./dto/product.dto.ts";
import { type Duplicate, type Filter, type Key, MasterDataService, type Table } from "./master-data.service.ts";
import { haveStockMovements } from "./stock-movements.ts";

const VALUES = {
  productCode: true,
  barcode: true,
  name: true,
  description: true,
  categoryId: true,
  brandId: true,
  unitId: true,
  hsnCode: true,
  gstRate: true,
  gstTreatment: true,
  purchasePrice: true,
  sellingPrice: true,
  mrp: true,
  minimumStockLevel: true,
  trackBatches: true,
  status: true,
} satisfies Prisma.ProductSelect;

/** Without the purchase price, which {@link visible} adds. */
const PRODUCT = {
  id: true,
  productCode: true,
  barcode: true,
  name: true,
  description: true,
  category: { select: { id: true, name: true, status: true } },
  brand: { select: { id: true, name: true, status: true } },
  unit: { select: { id: true, name: true, symbol: true, decimalPlaces: true, status: true } },
  hsnCode: true,
  gstRate: true,
  gstTreatment: true,
  sellingPrice: true,
  mrp: true,
  minimumStockLevel: true,
  trackBatches: true,
  status: true,
  createdAt: true,
  createdById: true,
  updatedAt: true,
  updatedById: true,
} satisfies Prisma.ProductSelect;

export type Product = Prisma.ProductGetPayload<{ select: typeof PRODUCT }> & {
  /** Only for users who may see costs. Absent for others, not null. */
  purchasePrice?: Prisma.Decimal;
};
type ProductValues = Prisma.ProductGetPayload<{ select: typeof VALUES }>;

/** Text from a request, or a value from the database. */
type Decimal = Prisma.Decimal | string;

const VIEW_COST: PermissionCode = "inventory:view-cost";
const UPDATE: PermissionCode = "products:update";
const UPDATE_PRICES: PermissionCode = "products:update-prices";

const PRICES: readonly string[] = [
  "purchasePrice",
  "sellingPrice",
  "mrp",
  "gstRate",
  "gstTreatment",
] satisfies (keyof ProductValues)[];
const isPrice = (field: string) => PRICES.includes(field);

/** The purchase price reveals the margin, so what users without the permission receive is read without it. */
const visible = () => ({ ...PRODUCT, purchasePrice: requireTenant().permissions.has(VIEW_COST) });

@Injectable()
export class ProductsService extends MasterDataService<Product, ProductValues, CreateProductDto> {
  protected readonly auditName = "product";
  protected readonly entityType = "product";
  protected readonly notFound = { code: "PRODUCT_NOT_FOUND", message: "Product not found" };
  protected readonly searchIn = ["name", "productCode", "barcode"] as const;

  protected readonly duplicates: Record<string, Duplicate> = {
    products_tenant_id_product_code_key: {
      code: "PRODUCT_CODE_EXISTS",
      field: "productCode",
      message: "Another product, possibly an inactive one, has this code",
    },
    products_tenant_id_barcode_key: {
      code: "PRODUCT_BARCODE_EXISTS",
      field: "barcode",
      message: "Another product, possibly an inactive one, has this barcode",
    },
  };

  protected readonly table: Table<Product, ProductValues, CreateProductDto> = {
    findMany: (tx, list) => tx.product.findMany({ ...list, select: visible() }),
    count: (tx, where) => tx.product.count({ where }),
    find: (tx, where) => tx.product.findFirst({ where, select: visible() }),
    // Unlike the other tables FOR UPDATE, so that a stock movement cannot be added meanwhile: its
    // foreign key waits for this lock.
    lock: (tx, { tenantId, id }) => tx.$queryRaw`
      SELECT 1 FROM products WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR UPDATE`,
    read: (tx, where) => tx.product.findFirst({ where, select: VALUES }),
    create: (tx, data) => tx.product.create({ data, select: { id: true, ...VALUES } }),
    update: (tx, where, data) => tx.product.update({ where, data, select: { id: true } }),
  };

  async create(values: CreateProductDto): Promise<Product> {
    assertMrp(values);
    return this.insert({ ...values, gstTreatment: gstTreatmentOf(values.gstRate, values.gstTreatment) });
  }

  async update(id: string, request: UpdateProductDto): Promise<Product> {
    assertMayChange(request);
    const { gstRate, purchasePrice, sellingPrice, mrp, minimumStockLevel, ...values } = request;
    return this.change(id, "update", {
      ...values,
      // As decimals, so that 12.50 is not a change of 12.5.
      gstRate: decimal(gstRate),
      purchasePrice: decimal(purchasePrice),
      sellingPrice: decimal(sellingPrice),
      mrp: decimal(mrp),
      minimumStockLevel: decimal(minimumStockLevel),
    });
  }

  /** The treatment follows the rate. A reason for having no GST ends with a rate, and is asked for again without one. */
  protected override complete(current: ProductValues, requested: Partial<ProductValues>): Partial<ProductValues> {
    if (requested.gstRate === undefined && requested.gstTreatment === undefined) return requested;
    const gstRate = requested.gstRate ?? current.gstRate;
    const kept = gstRate.isZero() && current.gstRate.isZero() ? current.gstTreatment : null;
    const wanted = requested.gstTreatment === undefined ? kept : requested.gstTreatment;
    return { ...requested, gstTreatment: gstTreatmentOf(gstRate, wanted) };
  }

  protected override filter(
    query: ListProductsDto,
  ): Omit<Filter, "tenantId"> & Pick<ListProductsDto, "categoryId" | "brandId"> {
    return { ...super.filter(query), categoryId: query.categoryId, brandId: query.brandId };
  }

  protected override async beforeCreate(
    tx: TenantClient,
    tenantId: string,
    { categoryId, brandId, unitId }: CreateProductDto,
  ): Promise<void> {
    await assertAvailable(tx, tenantId, { categoryId, brandId, unitId });
  }

  /** A category, brand or unit that the product already has may be inactive. Only a new one must be active. */
  protected override async beforeUpdate(
    tx: TenantClient,
    { tenantId, id }: Key,
    current: ProductValues,
    after: AuditValues<ProductValues>,
  ): Promise<void> {
    if (after.mrp !== undefined || after.sellingPrice !== undefined) assertMrp({ ...current, ...after });
    await assertAvailable(tx, tenantId, after);
    if (after.unitId === undefined && after.trackBatches === undefined) return;
    if (await haveStockMovements(tx, { tenantId, id })) {
      const field = after.unitId === undefined ? "trackBatches" : "unitId";
      const message = "The unit and batch tracking of a product with stock movements can no longer be changed";
      throw new ConflictException({
        code: "PRODUCT_HAS_STOCK_MOVEMENTS",
        message,
        errors: [{ field, message }],
      });
    }
  }

  /** Changed prices get a record of their own, so that they can be found in the audit log. */
  protected override async recordChange(
    tx: TenantClient,
    id: string,
    action: string,
    { before, after }: ChangedValues<ProductValues>,
  ): Promise<void> {
    const pick = (values: object, prices: boolean) =>
      Object.fromEntries(Object.entries(values).filter(([field]) => isPrice(field) === prices));
    for (const prices of [false, true]) {
      const changed = pick(after, prices);
      if (Object.keys(changed).length === 0) continue;
      await this.record(tx, id, prices ? "update-prices" : action, { before: pick(before, prices), after: changed });
    }
  }
}

/**
 * A rate and a treatment that contradict each other are refused. A rate of 0 says nothing about the reason, so that
 * is never guessed.
 */
export function gstTreatmentOf(gstRate: Decimal, treatment: GstTreatment | null | undefined): GstTreatment | null {
  const isTaxed = !new Prisma.Decimal(gstRate).isZero();
  if (isTaxed && treatment && treatment !== "TAXABLE") throw treatmentMismatch("Goods with a GST rate are taxable");
  if (!isTaxed && treatment === "TAXABLE") {
    throw treatmentMismatch("Say whether goods with a GST rate of 0 are nil-rated, exempt or outside GST");
  }
  return isTaxed ? "TAXABLE" : (treatment ?? null);
}

const treatmentMismatch = (message: string) =>
  new BadRequestException({
    code: "GST_TREATMENT_MISMATCH",
    message,
    errors: [{ field: "gstTreatment", message }],
  });

function decimal(value: string): Prisma.Decimal;
function decimal(value: string | undefined): Prisma.Decimal | undefined;
function decimal(value: string | null | undefined): Prisma.Decimal | null | undefined;
function decimal(value: string | null | undefined) {
  return typeof value === "string" ? new Prisma.Decimal(value) : value;
}

/**
 * Prices and the tax rate need another permission than the rest. What counts is that a field is sent,
 * even with the value it already has. Otherwise the answer would confirm a guess of the purchase price.
 */
function assertMayChange(request: UpdateProductDto): void {
  const sent = Object.entries(request).flatMap(([field, value]) => (value === undefined ? [] : [field]));
  const needed = new Set(sent.map((field) => (isPrice(field) ? UPDATE_PRICES : UPDATE)));
  if (needed.size === 0) needed.add(UPDATE);
  const { permissions } = requireTenant();
  if (![...needed].every((permission) => permissions.has(permission))) {
    throw new ForbiddenException("You do not have permission to do this");
  }
}

/**
 * Compares the two as entered. Whether the selling price includes tax is not decided yet (OQ-06), and MRP
 * always does, so a price without tax may still exceed the MRP once the tax is added.
 */
function assertMrp({ mrp, sellingPrice }: { mrp?: Decimal | null; sellingPrice: Decimal }): void {
  if (mrp === undefined || mrp === null || !new Prisma.Decimal(mrp).lessThan(sellingPrice)) return;
  throw new BadRequestException({
    code: "MRP_BELOW_SELLING_PRICE",
    message: "The MRP is lower than the selling price",
    errors: [{ field: "mrp", message: "mrp must not be lower than sellingPrice" }],
  });
}

/**
 * Checks the references that a product is given, and locks them so that they stay active until it is saved.
 * One that is inactive, does not exist or belongs to another business gets the same answer.
 */
async function assertAvailable(
  tx: TenantClient,
  tenantId: string,
  { categoryId, brandId, unitId }: { categoryId?: string; brandId?: string | null; unitId?: string },
): Promise<void> {
  if (categoryId) {
    const found = await tx.$queryRaw<unknown[]>`
      SELECT 1 FROM product_categories
      WHERE tenant_id = ${tenantId}::uuid AND id = ${categoryId}::uuid AND status = 'ACTIVE' FOR SHARE`;
    if (found.length === 0) throw notAvailable("CATEGORY_NOT_AVAILABLE", "categoryId", "category");
  }
  if (brandId) {
    const found = await tx.$queryRaw<unknown[]>`
      SELECT 1 FROM brands
      WHERE tenant_id = ${tenantId}::uuid AND id = ${brandId}::uuid AND status = 'ACTIVE' FOR SHARE`;
    if (found.length === 0) throw notAvailable("BRAND_NOT_AVAILABLE", "brandId", "brand");
  }
  if (unitId) {
    const found = await tx.$queryRaw<unknown[]>`
      SELECT 1 FROM units
      WHERE tenant_id = ${tenantId}::uuid AND id = ${unitId}::uuid AND status = 'ACTIVE' FOR SHARE`;
    if (found.length === 0) throw notAvailable("UNIT_NOT_AVAILABLE", "unitId", "unit");
  }
}

const notAvailable = (code: string, field: string, what: string) =>
  new BadRequestException({
    code,
    message: `The business has no such active ${what}`,
    errors: [{ field, message: `${field} must be the ID of an active ${what} of the business` }],
  });
