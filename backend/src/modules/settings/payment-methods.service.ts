import { Injectable, NotFoundException } from "@nestjs/common";
import { conflict } from "../../common/errors.ts";
import { type TenantClient, TenantDatabase } from "../../database/tenant-database.ts";
import { violatedIndex } from "../../database/unique-violation.ts";
import { Prisma } from "../../generated/prisma/client.ts";
import type { PaymentMethodKind, RecordStatus } from "../../generated/prisma/enums.ts";
import { AuditService, changedValues } from "../audit/index.ts";
import type { CreatePaymentMethodDto } from "./dto/payment-method.dto.ts";

const METHOD = {
  id: true,
  name: true,
  kind: true,
  status: true,
  createdAt: true,
  createdById: true,
  updatedAt: true,
  updatedById: true,
} satisfies Prisma.PaymentMethodSelect;

export type PaymentMethod = Prisma.PaymentMethodGetPayload<{ select: typeof METHOD }>;

export interface LockedPaymentMethod {
  id: string;
  name: string;
  kind: PaymentMethodKind;
}

/** How the business receives and pays money. Payments refer to a method, so it is deactivated and never deleted. */
@Injectable()
export class PaymentMethodsService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly audit: AuditService,
  ) {}

  /** All of them, as a business has only a few. */
  async list(status?: RecordStatus): Promise<PaymentMethod[]> {
    return this.database.run((tx, { tenantId }) =>
      tx.paymentMethod.findMany({
        where: { tenantId, status },
        select: METHOD,
        orderBy: [{ name: "asc" }, { id: "asc" }],
      }),
    );
  }

  async create({ name, kind }: CreatePaymentMethodDto): Promise<PaymentMethod> {
    return this.database.run(async (tx, { tenantId, userId }) => {
      const method = await refuseSameName(
        tx.paymentMethod.create({
          data: { tenantId, name, kind, createdById: userId, updatedById: userId },
          select: METHOD,
        }),
      );
      const after = { name, kind, status: method.status };
      await this.audit.record(tx, {
        action: "payment-method.create",
        entityType: "payment_method",
        entityId: method.id,
        after,
      });
      return method;
    });
  }

  /**
   * Only until a payment or expense uses the method. They show its name, so another one would change what was recorded
   * about all of them. A new method takes its place.
   */
  async rename(id: string, name: string): Promise<PaymentMethod> {
    return this.change(id, "update", { name });
  }

  /** Payments keep a method that is inactive. It can no longer be chosen. */
  async setStatus(id: string, status: RecordStatus): Promise<PaymentMethod> {
    return this.change(id, status === "ACTIVE" ? "activate" : "deactivate", { status });
  }

  /**
   * An active method, which stays as it is until the transaction ends.
   *
   * @param exclusive For a change of what belongs to the method: one at a time.
   */
  async findActive(
    tx: TenantClient,
    tenantId: string,
    id: string,
    { exclusive = false } = {},
  ): Promise<LockedPaymentMethod | undefined> {
    const [method] = await tx.$queryRaw<LockedPaymentMethod[]>`
      SELECT id, name, kind::text FROM payment_methods
      WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid AND status = 'ACTIVE'
      ${exclusive ? Prisma.sql`FOR NO KEY UPDATE` : Prisma.sql`FOR SHARE`}`;
    return method;
  }

  private async change(
    id: string,
    action: string,
    requested: { name?: string; status?: RecordStatus },
  ): Promise<PaymentMethod> {
    return this.database.run(async (tx, { tenantId, userId }) => {
      await tx.$queryRaw`
        SELECT 1 FROM payment_methods WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR NO KEY UPDATE`;
      const current = await tx.paymentMethod.findFirst({ where: { tenantId, id }, select: METHOD });
      if (!current) {
        throw new NotFoundException({ code: "PAYMENT_METHOD_NOT_FOUND", message: "Payment method not found" });
      }
      const { name, status } = current;
      const { before, after } = changedValues<{ name: string; status: RecordStatus }>({ name, status }, requested);
      if (Object.keys(after).length === 0) return current;
      if (after.name !== undefined && (await isUsed(tx, tenantId, id))) {
        const message =
          "Payments or expenses use this method, so its name is part of them. Deactivate it and add another one";
        throw conflict("PAYMENT_METHOD_USED", "name", message);
      }
      const method = await refuseSameName(
        tx.paymentMethod.update({ where: { id, tenantId }, data: { ...after, updatedById: userId }, select: METHOD }),
      );
      await this.audit.record(tx, {
        action: `payment-method.${action}`,
        entityType: "payment_method",
        entityId: id,
        before,
        after,
      });
      return method;
    });
  }
}

/**
 * Whether any payment or expense uses a locked method. Both lock their method as well, so none can be added meanwhile.
 * This reads tables of `payments` and `expenses`, which depend on this module and cannot be asked (AD-64).
 */
async function isUsed(tx: TenantClient, tenantId: string, id: string): Promise<boolean> {
  const query = { where: { tenantId, paymentMethodId: id }, select: { id: true } };
  return (await tx.payment.findFirst(query)) !== null || (await tx.expense.findFirst(query)) !== null;
}

async function refuseSameName<T>(write: Promise<T>): Promise<T> {
  try {
    return await write;
  } catch (error) {
    if (violatedIndex(error) !== "payment_methods_tenant_id_name_key") throw error;
    const message = "Another payment method, possibly an inactive one, has this name";
    throw conflict("PAYMENT_METHOD_NAME_EXISTS", "name", message);
  }
}
