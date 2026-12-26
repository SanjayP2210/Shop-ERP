import { Injectable, NotFoundException } from "@nestjs/common";
import { conflict } from "../../common/errors.ts";
import { type TenantClient, TenantDatabase } from "../../database/tenant-database.ts";
import { violatedIndex } from "../../database/unique-violation.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import type { RecordStatus } from "../../generated/prisma/enums.ts";
import { AuditService, changedValues } from "../audit/index.ts";

const CATEGORY = {
  id: true,
  name: true,
  status: true,
  createdAt: true,
  createdById: true,
  updatedAt: true,
  updatedById: true,
} satisfies Prisma.ExpenseCategorySelect;

export type ExpenseCategory = Prisma.ExpenseCategoryGetPayload<{ select: typeof CATEGORY }>;

/** Each business has its own (CB-12). Expenses refer to them, so they are deactivated and never deleted. */
@Injectable()
export class ExpenseCategoriesService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly audit: AuditService,
  ) {}

  /** All of them, as a business has only a few. */
  async list(status?: RecordStatus): Promise<ExpenseCategory[]> {
    return this.database.run((tx, { tenantId }) =>
      tx.expenseCategory.findMany({
        where: { tenantId, status },
        select: CATEGORY,
        orderBy: [{ name: "asc" }, { id: "asc" }],
      }),
    );
  }

  async create(name: string): Promise<ExpenseCategory> {
    return this.database.run(async (tx, { tenantId, userId }) => {
      const category = await refuseSameName(
        tx.expenseCategory.create({
          data: { tenantId, name, createdById: userId, updatedById: userId },
          select: CATEGORY,
        }),
      );
      await this.audit.record(tx, {
        action: "expense-category.create",
        entityType: "expense_category",
        entityId: category.id,
        after: { name, status: category.status },
      });
      return category;
    });
  }

  /** Only until an expense uses it, as for payment methods (AD-64): otherwise old expenses would mean something else. */
  async rename(id: string, name: string): Promise<ExpenseCategory> {
    return this.change(id, "update", { name });
  }

  async setStatus(id: string, status: RecordStatus): Promise<ExpenseCategory> {
    return this.change(id, status === "ACTIVE" ? "activate" : "deactivate", { status });
  }

  /** Whether the category is active. If so, it stays as it is until the transaction ends. */
  async lockActive(tx: TenantClient, tenantId: string, id: string): Promise<boolean> {
    const rows = await tx.$queryRaw<unknown[]>`
      SELECT 1 FROM expense_categories
      WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid AND status = 'ACTIVE' FOR SHARE`;
    return rows.length > 0;
  }

  private async change(
    id: string,
    action: "update" | "activate" | "deactivate",
    requested: { name?: string; status?: RecordStatus },
  ): Promise<ExpenseCategory> {
    return this.database.run(async (tx, { tenantId, userId }) => {
      await tx.$queryRaw`
        SELECT 1 FROM expense_categories
        WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR NO KEY UPDATE`;
      const current = await tx.expenseCategory.findFirst({ where: { tenantId, id }, select: CATEGORY });
      if (!current) {
        throw new NotFoundException({ code: "EXPENSE_CATEGORY_NOT_FOUND", message: "Expense category not found" });
      }
      const { name, status } = current;
      const { before, after } = changedValues<{ name: string; status: RecordStatus }>({ name, status }, requested);
      if (Object.keys(after).length === 0) return current;
      const isUsed = { where: { tenantId, categoryId: id }, select: { id: true } };
      if (after.name !== undefined && (await tx.expense.findFirst(isUsed))) {
        const message = "Expenses use this category, so its name is part of them. Deactivate it and add another one";
        throw conflict("EXPENSE_CATEGORY_USED", "name", message);
      }
      const category = await refuseSameName(
        tx.expenseCategory.update({
          where: { id, tenantId },
          data: { ...after, updatedById: userId },
          select: CATEGORY,
        }),
      );
      await this.audit.record(tx, {
        action: `expense-category.${action}`,
        entityType: "expense_category",
        entityId: id,
        before,
        after,
      });
      return category;
    });
  }
}

async function refuseSameName<T>(write: Promise<T>): Promise<T> {
  try {
    return await write;
  } catch (error) {
    if (violatedIndex(error) !== "expense_categories_tenant_id_name_key") throw error;
    const message = "Another expense category, possibly an inactive one, has this name";
    throw conflict("EXPENSE_CATEGORY_NAME_EXISTS", "name", message);
  }
}
