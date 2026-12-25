import { Injectable } from "@nestjs/common";
import type { Prisma } from "../../generated/prisma/client.ts";
import type { CreateCategoryDto, UpdateCategoryDto } from "./dto/category.dto.ts";
import { type Duplicate, MasterDataService, type Table } from "./master-data.service.ts";

const VALUES = { name: true, description: true, status: true } satisfies Prisma.ProductCategorySelect;
const CATEGORY = {
  id: true,
  ...VALUES,
  createdAt: true,
  createdById: true,
  updatedAt: true,
  updatedById: true,
} satisfies Prisma.ProductCategorySelect;

export type Category = Prisma.ProductCategoryGetPayload<{ select: typeof CATEGORY }>;
type CategoryValues = Prisma.ProductCategoryGetPayload<{ select: typeof VALUES }>;

@Injectable()
export class CategoriesService extends MasterDataService<Category, CategoryValues, CreateCategoryDto> {
  protected readonly auditName = "category";
  protected readonly entityType = "product_category";
  protected readonly notFound = { code: "CATEGORY_NOT_FOUND", message: "Category not found" };
  protected readonly searchIn = ["name"] as const;

  protected readonly duplicates: Record<string, Duplicate> = {
    product_categories_tenant_id_name_key: {
      code: "CATEGORY_NAME_EXISTS",
      field: "name",
      message: "Another category, possibly an inactive one, has this name",
    },
  };

  protected readonly table: Table<Category, CategoryValues, CreateCategoryDto> = {
    findMany: (tx, list) => tx.productCategory.findMany({ ...list, select: CATEGORY }),
    count: (tx, where) => tx.productCategory.count({ where }),
    find: (tx, where) => tx.productCategory.findFirst({ where, select: CATEGORY }),
    lock: (tx, { tenantId, id }) => tx.$queryRaw`
      SELECT 1 FROM product_categories WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR NO KEY UPDATE`,
    read: (tx, where) => tx.productCategory.findFirst({ where, select: VALUES }),
    create: (tx, data) => tx.productCategory.create({ data, select: { id: true, ...VALUES } }),
    update: (tx, where, data) => tx.productCategory.update({ where, data, select: { id: true } }),
  };

  async create(values: CreateCategoryDto): Promise<Category> {
    return this.insert(values);
  }

  async update(id: string, values: UpdateCategoryDto): Promise<Category> {
    return this.change(id, "update", values);
  }
}
