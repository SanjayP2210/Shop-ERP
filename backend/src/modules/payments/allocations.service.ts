import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { type BusinessDate, fromDate, toDate, today } from "../../common/business-date.ts";
import { type Decimal, ZERO, exact } from "../../common/decimal.ts";
import { invalid } from "../../common/errors.ts";
import type { Settleable } from "../../common/settlement.ts";
import { type TenantClient, TenantDatabase, type TenantScope } from "../../database/tenant-database.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import { OpeningBalancesService, assertMayViewAmounts, mayViewAmounts } from "../accounting/index.ts";
import { AuditService } from "../audit/index.ts";
import type { PartyKind } from "../parties/index.ts";
import { PurchaseSettlementService } from "../purchases/index.ts";
import { SaleSettlementService } from "../sales/index.ts";
import { IdempotencyService } from "../settings/index.ts";
import { TenantsService } from "../tenants/index.ts";
import {
  type Reference,
  SOURCES,
  type SourceType,
  TARGETS,
  type TargetType,
  assertAvailable,
  assertDistinct,
  byRecord,
  keyOf,
} from "./allocation.ts";
import type { CreateAllocationsDto, ListAllocationsDto } from "./dto/payment.dto.ts";
import { PAYMENT_TYPES } from "./payment-rules.ts";

const PAYMENT = {
  select: { id: true, paymentNumber: true, paymentDate: true, customerId: true },
} satisfies Prisma.PaymentDefaultArgs;
const OPENING = {
  select: { id: true, balanceDate: true, customerId: true },
} satisfies Prisma.OpeningBalanceDefaultArgs;
const RETURN = { select: { id: true, returnNumber: true, returnDate: true } };

export const ALLOCATION = {
  id: true,
  sourcePayment: PAYMENT,
  sourceSalesReturn: RETURN,
  sourcePurchaseReturn: RETURN,
  sourceOpeningBalance: OPENING,
  targetSale: { select: { id: true, invoiceNumber: true, invoiceDate: true } },
  targetPurchase: { select: { id: true, purchaseNumber: true, purchaseDate: true } },
  targetRefund: PAYMENT,
  targetOpeningBalance: OPENING,
  amount: true,
  allocationDate: true,
  releasedAt: true,
  releasedById: true,
  releaseReason: true,
  createdAt: true,
  createdById: true,
} satisfies Prisma.PaymentAllocationSelect;
export type AllocationRow = Prisma.PaymentAllocationGetPayload<{ select: typeof ALLOCATION }>;

interface Named<T extends string> extends Reference<T> {
  /** Null for an opening balance. */
  number: string | null;
  date: BusinessDate;
}

export interface Allocation {
  id: string;
  source: Named<SourceType>;
  target: Named<TargetType>;
  /** Absent for users who may not see amounts of suppliers. */
  amount?: Decimal;
  allocationDate: BusinessDate;
  releasedAt: Date | null;
  releasedById: string | null;
  releaseReason: string | null;
  createdAt: Date;
  createdById: string;
}

export interface NewAllocation {
  source: Reference<SourceType>;
  target: Reference<TargetType>;
  amount: Decimal;
  date: BusinessDate;
}

/**
 * Matches credits to what they settle. This changes which documents are open, never what the customer or
 * supplier owes, so nothing here is posted to a ledger.
 *
 * Rows are locked in one order everywhere: payments, returns, opening balances, refunds, then invoices and bills.
 * An allocation is only added or released while its source or its refund is locked, so the allocations of a
 * locked payment cannot change.
 */
@Injectable()
export class AllocationsService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly tenants: TenantsService,
    private readonly openings: OpeningBalancesService,
    private readonly sales: SaleSettlementService,
    private readonly purchases: PurchaseSettlementService,
    private readonly idempotency: IdempotencyService,
    private readonly audit: AuditService,
  ) {}

  /** Of one record, the oldest first. This is how a user finds what to release before a document can be corrected. */
  async list({ recordType, recordId, page, pageSize }: ListAllocationsDto) {
    return this.database.run(async (tx, { tenantId }) => {
      const where = { tenantId, OR: sidesOf({ type: recordType, id: recordId }) };
      const rows = await tx.paymentAllocation.findMany({
        where,
        select: ALLOCATION,
        orderBy: { id: "asc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      });
      return { rows: rows.map(viewAllocation), total: await tx.paymentAllocation.count({ where }) };
    });
  }

  /** Uses an advance or a credit later. Returns every allocation of it that is in effect. */
  async create(request: CreateAllocationsDto, key: string): Promise<Allocation[]> {
    const { partyKind, source, targets } = request;
    assertMayViewAmounts(partyKind);
    assertAllowed("source.type", SOURCES[partyKind], source);
    targets.forEach((target, index) => assertAllowed(`targets.${index}.type`, TARGETS[partyKind], target));
    assertDistinct("targets", targets);
    return this.database.post(async (tx, scope) => {
      const { tenantId } = scope;
      await this.idempotency.once(tx, scope, key, "payment-allocation.create", request, async () => {
        const { timezone } = await this.tenants.documentSettings(tx, { lock: true });
        const credit = (await this.lockSources(tx, tenantId, partyKind, [source])).get(keyOf(source));
        if (!credit) {
          throw invalid("ALLOCATION_NOT_AVAILABLE", "source.id", "There is no such payment or credit in effect");
        }
        const open = await this.lockTargets(tx, tenantId, partyKind, targets);
        assertAvailable("targets", credit.partyId, targets, open);
        const allocations = targets.map(({ type, id, amount }) => ({
          source,
          target: { type, id },
          amount: exact(amount),
          date: today(timezone),
        }));
        const wanted = allocations.reduce((sum, { amount }) => sum.plus(amount), ZERO);
        if (wanted.greaterThan(credit.available)) {
          throw new ConflictException({
            code: "CREDIT_TOO_LOW",
            message: `Only ${exact(credit.available).toFixed(2)} is left of this payment or credit`,
          });
        }
        await this.write(tx, scope, allocations);
        await this.audit.record(tx, {
          action: "payment-allocation.create",
          entityType: SOURCE_ENTITIES[source.type],
          entityId: source.id,
          after: { targets: targets.map(({ type, id, amount }) => ({ type, id, amount })) },
        });
        return source.id;
      });
      const rows = await tx.paymentAllocation.findMany({
        where: { tenantId, releasedAt: null, ...sourceColumn(source) },
        select: ALLOCATION,
        orderBy: { id: "asc" },
      });
      return rows.map(viewAllocation);
    });
  }

  /** Makes the credit available again, and the document unpaid. */
  async releaseOne(id: string, reason: string): Promise<Allocation> {
    return this.database.post(async (tx, scope) => {
      const { tenantId } = scope;
      const find = () => tx.paymentAllocation.findFirst({ where: { tenantId, id }, select: ALLOCATION });
      const found = await find();
      if (!found) {
        throw new NotFoundException({ code: "ALLOCATION_NOT_FOUND", message: "Allocation not found" });
      }
      const partyKind = partyKindOf(found);
      assertMayViewAmounts(partyKind);
      const { source, target } = viewAllocation(found);
      if (target.type === "PAYMENT") {
        const message = "A refund keeps what covers it. Reverse the payment or the refund instead";
        throw new ConflictException({ code: "REFUND_ALLOCATION", message });
      }
      await this.lockSources(tx, tenantId, partyKind, [source]);
      const current = await find();
      if (current?.releasedAt !== null) {
        const message = "The allocation is already released";
        throw new ConflictException({ code: "ALLOCATION_RELEASED", message });
      }
      await this.lockTargets(tx, tenantId, partyKind, [target]);
      await this.release(tx, scope, [current], reason);
      await this.audit.record(tx, {
        action: "payment-allocation.release",
        entityType: "payment_allocation",
        entityId: id,
        before: auditValues(current),
        after: { reason },
      });
      return viewAllocation((await find())!);
    });
  }

  /** Locks the credits among these that are in effect for this kind of party, by {@link keyOf}. */
  async lockSources(
    tx: TenantClient,
    tenantId: string,
    kind: PartyKind,
    sources: readonly Reference<SourceType>[],
  ): Promise<Map<string, Settleable>> {
    const locked = new Map<string, Settleable>();
    const lock = lockInto(locked, sources);
    await lock(
      "PAYMENT",
      (ids) => tx.$queryRaw<Settleable[]>`
        SELECT id, coalesce(customer_id, supplier_id) AS "partyId", payment_number AS number, payment_date AS date,
          amount - allocated_amount AS available
        FROM payments
        WHERE tenant_id = ${tenantId}::uuid AND id = ANY(${ids}::uuid[]) AND status = 'POSTED'
          AND payment_type = ${PAYMENT_TYPES[kind].payment}::"PaymentType"
        ORDER BY id FOR UPDATE`,
    );
    if (kind === "customer") await lock("SALES_RETURN", (ids) => this.sales.lockReturns(tx, tenantId, ids));
    else await lock("PURCHASE_RETURN", (ids) => this.purchases.lockReturns(tx, tenantId, ids));
    await lock("OPENING_BALANCE", (ids) => this.openings.lock(tx, tenantId, kind, "ADVANCE", ids));
    return locked;
  }

  /** What is owed for the invoice or bill of each return among these, by the ID of the return. Lock the sources first. */
  async owedForReturned(
    tx: TenantClient,
    tenantId: string,
    kind: PartyKind,
    sources: readonly Reference<SourceType>[],
  ): Promise<Map<string, Decimal>> {
    const ids = sources.filter(isReturn).map(({ id }) => id);
    if (ids.length === 0) return new Map();
    return (kind === "customer" ? this.sales : this.purchases).owedForReturned(tx, tenantId, ids);
  }

  /** The same for what is still owed. Sources must be locked first. */
  async lockTargets(
    tx: TenantClient,
    tenantId: string,
    kind: PartyKind,
    targets: readonly Reference<TargetType>[],
  ): Promise<Map<string, Settleable>> {
    const locked = new Map<string, Settleable>();
    const lock = lockInto(locked, targets);
    await lock(
      "PAYMENT",
      (ids) => tx.$queryRaw<Settleable[]>`
        SELECT id, coalesce(customer_id, supplier_id) AS "partyId", payment_number AS number, payment_date AS date,
          amount - allocated_amount AS available
        FROM payments
        WHERE tenant_id = ${tenantId}::uuid AND id = ANY(${ids}::uuid[]) AND status = 'POSTED'
          AND payment_type = ${PAYMENT_TYPES[kind].refund}::"PaymentType"
        ORDER BY id FOR UPDATE`,
    );
    await lock("OPENING_BALANCE", (ids) => this.openings.lock(tx, tenantId, kind, "DUE", ids));
    if (kind === "customer") await lock("SALE", (ids) => this.sales.lockDocuments(tx, tenantId, ids));
    else await lock("PURCHASE", (ids) => this.purchases.lockDocuments(tx, tenantId, ids));
    return locked;
  }

  /** Saves allocations between locked records, whose limits the caller has checked. */
  async write(
    tx: TenantClient,
    { tenantId, userId }: TenantScope,
    allocations: readonly NewAllocation[],
  ): Promise<void> {
    if (allocations.length === 0) return;
    await tx.paymentAllocation.createMany({
      data: allocations.map(({ source, target, amount, date }) => ({
        tenantId,
        ...sourceColumn(source),
        ...targetColumn(target),
        amount,
        allocationDate: toDate(date),
        createdById: userId,
      })),
    });
    await this.adjust(tx, tenantId, allocations);
  }

  /** Releases active allocations between locked records. They stay as history. */
  async release(
    tx: TenantClient,
    { tenantId, userId }: TenantScope,
    rows: readonly AllocationRow[],
    reason: string,
  ): Promise<void> {
    if (rows.length === 0) return;
    await tx.paymentAllocation.updateMany({
      where: { tenantId, id: { in: rows.map(({ id }) => id) }, releasedAt: null },
      data: { releasedAt: new Date(), releasedById: userId, releaseReason: reason },
    });
    const undone = rows.map((row) => {
      const { source, target } = viewAllocation(row);
      return { source, target, amount: exact(row.amount).negated() };
    });
    await this.adjust(tx, tenantId, undone);
  }

  /** Keeps the totals of both sides equal to their allocations. The database checks that at commit. */
  private async adjust(
    tx: TenantClient,
    tenantId: string,
    changes: readonly Pick<NewAllocation, "source" | "target" | "amount">[],
  ): Promise<void> {
    for (const { record, amount } of byRecord(changes.map(({ source, amount }) => ({ record: source, amount })))) {
      await this.use(tx, tenantId, record, amount);
    }
    // One call has either payments or returns as sources of a document, but the two count apart.
    for (const credited of [false, true]) {
      const settled = changes
        .filter(({ source }) => isReturn(source) === credited)
        .map(({ target, amount }) => ({ record: target, amount }));
      for (const { record, amount } of byRecord(settled)) {
        const amounts = credited ? ([ZERO, amount] as const) : ([amount, ZERO] as const);
        if (record.type === "SALE") await this.sales.settle(tx, tenantId, record.id, ...amounts);
        else if (record.type === "PURCHASE") await this.purchases.settle(tx, tenantId, record.id, ...amounts);
        else await this.use(tx, tenantId, record as Reference<"PAYMENT" | "OPENING_BALANCE">, amount);
      }
    }
  }

  private async use(
    tx: TenantClient,
    tenantId: string,
    { type, id }: Reference<SourceType>,
    amount: Decimal,
  ): Promise<void> {
    if (type === "SALES_RETURN") return this.sales.useCredit(tx, tenantId, id, amount);
    if (type === "PURCHASE_RETURN") return this.purchases.useCredit(tx, tenantId, id, amount);
    if (type === "OPENING_BALANCE") return this.openings.allocate(tx, tenantId, id, amount);
    const where = { id, tenantId };
    const { allocatedAmount } = await tx.payment.findUniqueOrThrow({ where, select: { allocatedAmount: true } });
    const data = { allocatedAmount: exact(allocatedAmount).plus(amount) };
    await tx.payment.update({ where, data, select: { id: true } });
  }
}

const SOURCE_ENTITIES = {
  PAYMENT: "payment",
  SALES_RETURN: "sales_return",
  PURCHASE_RETURN: "purchase_return",
  OPENING_BALANCE: "opening_balance",
} as const satisfies Record<SourceType, string>;

const isReturn = ({ type }: Reference<SourceType>) => type === "SALES_RETURN" || type === "PURCHASE_RETURN";

function sourceColumn({ type, id }: Reference<SourceType>) {
  if (type === "PAYMENT") return { sourcePaymentId: id };
  if (type === "SALES_RETURN") return { sourceSalesReturnId: id };
  if (type === "PURCHASE_RETURN") return { sourcePurchaseReturnId: id };
  return { sourceOpeningBalanceId: id };
}

function targetColumn({ type, id }: Reference<TargetType>) {
  if (type === "SALE") return { targetSaleId: id };
  if (type === "PURCHASE") return { targetPurchaseId: id };
  if (type === "PAYMENT") return { targetRefundId: id };
  return { targetOpeningBalanceId: id };
}

/** The columns that can name a record. Payments and opening balances can be on both sides. */
function sidesOf({ type, id }: Reference): Prisma.PaymentAllocationWhereInput[] {
  if (type === "SALE" || type === "PURCHASE") return [targetColumn({ type, id })];
  if (type === "SALES_RETURN" || type === "PURCHASE_RETURN") return [sourceColumn({ type, id })];
  return [sourceColumn({ type, id }), targetColumn({ type, id })];
}

function assertAllowed(field: string, allowed: readonly string[], { type }: Reference): void {
  if (allowed.includes(type)) return;
  throw invalid("ALLOCATION_NOT_AVAILABLE", field, `Must be one of ${allowed.join(", ")}`);
}

/** Locks the references of one type at a time. */
const lockInto =
  (locked: Map<string, Settleable>, references: readonly Reference[]) =>
  async (type: SourceType | TargetType, find: (ids: string[]) => Promise<Settleable[]>): Promise<void> => {
    const ids = references.filter((reference) => reference.type === type).map(({ id }) => id);
    if (ids.length === 0) return;
    for (const record of await find(ids)) locked.set(keyOf({ type, id: record.id }), record);
  };

function partyKindOf(row: AllocationRow): PartyKind {
  if (row.sourceSalesReturn) return "customer";
  if (row.sourcePurchaseReturn) return "supplier";
  return (row.sourcePayment ?? row.sourceOpeningBalance)!.customerId ? "customer" : "supplier";
}

const ofPayment = ({ id, paymentNumber, paymentDate }: NonNullable<AllocationRow["sourcePayment"]>) =>
  ({ type: "PAYMENT", id, number: paymentNumber, date: fromDate(paymentDate) }) as const;
const ofOpening = ({ id, balanceDate }: NonNullable<AllocationRow["sourceOpeningBalance"]>) =>
  ({ type: "OPENING_BALANCE", id, number: null, date: fromDate(balanceDate) }) as const;

function sourceOf(row: AllocationRow): Named<SourceType> {
  if (row.sourcePayment) return ofPayment(row.sourcePayment);
  if (row.sourceOpeningBalance) return ofOpening(row.sourceOpeningBalance);
  const { id, returnNumber, returnDate } = (row.sourceSalesReturn ?? row.sourcePurchaseReturn)!;
  const type = row.sourceSalesReturn ? "SALES_RETURN" : "PURCHASE_RETURN";
  return { type, id, number: returnNumber, date: fromDate(returnDate) };
}

function targetOf(row: AllocationRow): Named<TargetType> {
  if (row.targetRefund) return ofPayment(row.targetRefund);
  if (row.targetOpeningBalance) return ofOpening(row.targetOpeningBalance);
  if (row.targetSale) {
    const { id, invoiceNumber, invoiceDate } = row.targetSale;
    return { type: "SALE", id, number: invoiceNumber, date: fromDate(invoiceDate) };
  }
  const { id, purchaseNumber, purchaseDate } = row.targetPurchase!;
  return { type: "PURCHASE", id, number: purchaseNumber, date: fromDate(purchaseDate) };
}

export function viewAllocation(row: AllocationRow): Allocation {
  const { id, amount, allocationDate, releasedAt, releasedById, releaseReason, createdAt, createdById } = row;
  return {
    id,
    source: sourceOf(row),
    target: targetOf(row),
    ...(mayViewAmounts(partyKindOf(row)) && { amount }),
    allocationDate: fromDate(allocationDate),
    ...{ releasedAt, releasedById, releaseReason, createdAt, createdById },
  };
}

/** What an audit record says about an allocation. */
export function auditValues(row: AllocationRow) {
  const { source, target } = viewAllocation(row);
  return {
    source: { type: source.type, id: source.id },
    target: { type: target.type, id: target.id },
    amount: exact(row.amount).toFixed(),
  };
}
