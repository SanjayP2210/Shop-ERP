import { Injectable } from "@nestjs/common";
import type { Prisma } from "../../generated/prisma/client.ts";
import type { CreateBrandDto, UpdateBrandDto } from "./dto/brand.dto.ts";
import { type Duplicate, MasterDataService, type Table } from "./master-data.service.ts";

const VALUES = { name: true, status: true } satisfies Prisma.BrandSelect;
const BRAND = {
  id: true,
  ...VALUES,
  createdAt: true,
  createdById: true,
  updatedAt: true,
  updatedById: true,
} satisfies Prisma.BrandSelect;

export type Brand = Prisma.BrandGetPayload<{ select: typeof BRAND }>;
type BrandValues = Prisma.BrandGetPayload<{ select: typeof VALUES }>;

@Injectable()
export class BrandsService extends MasterDataService<Brand, BrandValues, CreateBrandDto> {
  protected readonly auditName = "brand";
  protected readonly entityType = "brand";
  protected readonly notFound = { code: "BRAND_NOT_FOUND", message: "Brand not found" };
  protected readonly searchIn = ["name"] as const;

  protected readonly duplicates: Record<string, Duplicate> = {
    brands_tenant_id_name_key: {
      code: "BRAND_NAME_EXISTS",
      field: "name",
      message: "Another brand, possibly an inactive one, has this name",
    },
  };

  protected readonly table: Table<Brand, BrandValues, CreateBrandDto> = {
    findMany: (tx, list) => tx.brand.findMany({ ...list, select: BRAND }),
    count: (tx, where) => tx.brand.count({ where }),
    find: (tx, where) => tx.brand.findFirst({ where, select: BRAND }),
    lock: (tx, { tenantId, id }) => tx.$queryRaw`
      SELECT 1 FROM brands WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR NO KEY UPDATE`,
    read: (tx, where) => tx.brand.findFirst({ where, select: VALUES }),
    create: (tx, data) => tx.brand.create({ data, select: { id: true, ...VALUES } }),
    update: (tx, where, data) => tx.brand.update({ where, data, select: { id: true } }),
  };

  async create(values: CreateBrandDto): Promise<Brand> {
    return this.insert(values);
  }

  async update(id: string, values: UpdateBrandDto): Promise<Brand> {
    return this.change(id, "update", values);
  }
}
