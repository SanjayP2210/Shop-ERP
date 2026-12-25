import { ConflictException, Injectable } from "@nestjs/common";
import type { TenantClient } from "../../database/tenant-database.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import type { CreateUnitDto, UpdateUnitDto } from "./dto/unit.dto.ts";
import { type Duplicate, type Key, MasterDataService, type Table } from "./master-data.service.ts";
import { haveStockMovements } from "./stock-movements.ts";

const VALUES = { name: true, symbol: true, decimalPlaces: true, status: true } satisfies Prisma.UnitSelect;
const UNIT = {
  id: true,
  ...VALUES,
  createdAt: true,
  createdById: true,
  updatedAt: true,
  updatedById: true,
} satisfies Prisma.UnitSelect;

export type Unit = Prisma.UnitGetPayload<{ select: typeof UNIT }>;
type UnitValues = Prisma.UnitGetPayload<{ select: typeof VALUES }>;

@Injectable()
export class UnitsService extends MasterDataService<Unit, UnitValues, CreateUnitDto> {
  protected readonly auditName = "unit";
  protected readonly entityType = "unit";
  protected readonly notFound = { code: "UNIT_NOT_FOUND", message: "Unit not found" };
  protected readonly searchIn = ["name", "symbol"] as const;

  protected readonly duplicates: Record<string, Duplicate> = {
    units_tenant_id_name_key: {
      code: "UNIT_NAME_EXISTS",
      field: "name",
      message: "Another unit, possibly an inactive one, has this name",
    },
    units_tenant_id_symbol_key: {
      code: "UNIT_SYMBOL_EXISTS",
      field: "symbol",
      message: "Another unit, possibly an inactive one, has this symbol",
    },
  };

  protected readonly table: Table<Unit, UnitValues, CreateUnitDto> = {
    findMany: (tx, list) => tx.unit.findMany({ ...list, select: UNIT }),
    count: (tx, where) => tx.unit.count({ where }),
    find: (tx, where) => tx.unit.findFirst({ where, select: UNIT }),
    lock: (tx, { tenantId, id }) => tx.$queryRaw`
      SELECT 1 FROM units WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR NO KEY UPDATE`,
    read: (tx, where) => tx.unit.findFirst({ where, select: VALUES }),
    create: (tx, data) => tx.unit.create({ data, select: { id: true, ...VALUES } }),
    update: (tx, where, data) => tx.unit.update({ where, data, select: { id: true } }),
  };

  async create(values: CreateUnitDto): Promise<Unit> {
    return this.insert(values);
  }

  async update(id: string, values: UpdateUnitDto): Promise<Unit> {
    return this.change(id, "update", values);
  }

  /** The quantities in the stock history were counted in this unit, so it must keep its meaning. */
  protected override async beforeUpdate(tx: TenantClient, { tenantId, id }: Key): Promise<void> {
    if (await haveStockMovements(tx, { tenantId, unitId: id })) {
      throw new ConflictException({
        code: "UNIT_HAS_STOCK_MOVEMENTS",
        message: "A product with stock movements uses this unit, so it can no longer be changed",
      });
    }
  }
}
