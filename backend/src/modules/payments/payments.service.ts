import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { type BusinessDate, fromDate, toDate, today } from "../../common/business-date.ts";
import { type Decimal, ZERO, exact, fits } from "../../common/decimal.ts";
import { invalid } from "../../common/errors.ts";
import { type TenantClient, TenantDatabase, type TenantScope } from "../../database/tenant-database.ts";
import { containsText } from "../../database/text-filter.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import type { MoneyDirection, PaymentType } from "../../generated/prisma/enums.ts";
import { PartyLedgerService, assertMayViewAmounts, mayViewAmounts } from "../accounting/index.ts";
import { AuditService } from "../audit/index.ts";
import { AccountPostingsService, isUniqueReference } from "../cash-bank/index.ts";
import type { Party, PartyKind } from "../parties/index.ts";
import {
  DocumentDatesService,
  DocumentNumbersService,
  IdempotencyService,
  type LockedPaymentMethod,
  PaymentMethodsService,
  assertChequeDetails,
} from "../settings/index.ts";
import { TenantsService } from "../tenants/index.ts";
import {
  type Part,
  type SourceType,
  type TargetType,
  assertAvailable,
  assertDistinct,
  assertNotOwed,
  keyOf,
  total,
} from "./allocation.ts";
import {
  ALLOCATION,
  type Allocation,
  type AllocationRow,
  AllocationsService,
  type NewAllocation,
  auditValues,
  viewAllocation,
} from "./allocations.service.ts";
import type { ListPaymentsDto } from "./dto/payment.dto.ts";
import { PAYMENT_TYPES } from "./payment-rules.ts";

const PAYMENT = {
  id: true,
  paymentNumber: true,
  paymentType: true,
  paymentDate: true,
  customer: { select: { id: true, customerCode: true, name: true } },
  supplier: { select: { id: true, supplierCode: true, name: true } },
  amount: true,
  allocatedAmount: true,
  paymentMethod: { select: { id: true, name: true, kind: true } },
  financialAccount: { select: { id: true, name: true, kind: true } },
  referenceNumber: true,
  chequeDate: true,
  notes: true,
  status: true,
  reversedAt: true,
  reversedById: true,
  reversalReason: true,
  createdAt: true,
  createdById: true,
} satisfies Prisma.PaymentSelect;
type Row = Prisma.PaymentGetPayload<{ select: typeof PAYMENT }>;

export type Payment = Omit<
  Row,
  "customer" | "supplier" | "paymentDate" | "chequeDate" | "amount" | "allocatedAmount"
> & {
  party: { kind: PartyKind; id: string; code: string; name: string };
  paymentDate: BusinessDate;
  chequeDate: BusinessDate | null;
  /** Like every amount, absent for users who may not see those of suppliers. */
  amount?: Decimal;
  allocatedAmount?: Decimal;
  /** The advance that is left. For a refund, what is owed of it again after a payment behind it was reversed. */
  unallocatedAmount?: Decimal;
};

/** With released allocations, as history. For a refund, the credits that it paid out. */
export type PaymentDetails = Payment & { allocations: Allocation[] };

/** What every payment has, whichever way the money goes. */
interface Money {
  paymentDate: BusinessDate;
  paymentMethodId: string;
  financialAccountId?: string;
  referenceNumber?: string | null;
  chequeDate?: BusinessDate | null;
  notes?: string | null;
  confirmDuplicate?: boolean;
  confirmNegativeBalance?: boolean;
}

type Targets = (Part & { type: TargetType })[];
type Credits = (Part & { type: SourceType })[];

const ACTIONS = {
  CUSTOMER_RECEIPT: "customer-receipt.create",
  SUPPLIER_PAYMENT: "supplier-payment.create",
  CUSTOMER_REFUND: "customer-refund.create",
  SUPPLIER_REFUND: "supplier-refund.create",
} as const satisfies Record<PaymentType, string>;

const DESCRIPTIONS = {
  CUSTOMER_RECEIPT: "Receipt",
  SUPPLIER_PAYMENT: "Payment",
  CUSTOMER_REFUND: "Refund",
  SUPPLIER_REFUND: "Refund",
} as const satisfies Record<PaymentType, string>;

/** What a payment does to the cash or bank account. */
const DIRECTIONS = {
  CUSTOMER_RECEIPT: "IN",
  SUPPLIER_PAYMENT: "OUT",
  CUSTOMER_REFUND: "OUT",
  SUPPLIER_REFUND: "IN",
} as const satisfies Record<PaymentType, MoneyDirection>;

/** Money in and out. It counts at once, is never edited, and is corrected by reversing it (BR-26). */
@Injectable()
export class PaymentsService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly tenants: TenantsService,
    private readonly dates: DocumentDatesService,
    private readonly numbers: DocumentNumbersService,
    private readonly methods: PaymentMethodsService,
    private readonly idempotency: IdempotencyService,
    private readonly ledger: PartyLedgerService,
    private readonly accounts: AccountPostingsService,
    private readonly allocations: AllocationsService,
    private readonly audit: AuditService,
  ) {}

  async list(query: ListPaymentsDto): Promise<{ rows: Payment[]; total: number }> {
    const { search, paymentType, status, customerId, supplierId, paymentMethodId, financialAccountId } = query;
    const { dateFrom, dateTo, sortOrder, page, pageSize } = query;
    return this.database.run(async (tx, { tenantId }) => {
      const matches = search ? containsText(search) : undefined;
      const where: Prisma.PaymentWhereInput = {
        ...{ tenantId, paymentType, status, customerId, supplierId, paymentMethodId, financialAccountId },
        paymentDate: { gte: dateFrom && toDate(dateFrom), lte: dateTo && toDate(dateTo) },
        ...(matches && {
          OR: [
            { paymentNumber: matches },
            { referenceNumber: matches },
            { customer: { is: { name: matches } } },
            { supplier: { is: { name: matches } } },
          ],
        }),
      };
      const rows = await tx.payment.findMany({
        where,
        select: PAYMENT,
        orderBy: [{ paymentDate: sortOrder }, { id: sortOrder }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      });
      return { rows: rows.map(view), total: await tx.payment.count({ where }) };
    });
  }

  async get(id: string): Promise<PaymentDetails> {
    return this.database.run((tx, { tenantId }) => this.find(tx, tenantId, id));
  }

  /** Money from a customer or to a supplier. What it does not settle now is an advance. */
  async pay(
    party: Party,
    { amount, allocations: targets, ...money }: Money & { amount: string; allocations: Targets },
    key: string,
  ): Promise<PaymentDetails> {
    assertMayViewAmounts(party.kind);
    assertDistinct("allocations", targets);
    if (total(targets).greaterThan(amount)) {
      const message = "More is allocated than the payment has";
      throw invalid("ALLOCATION_EXCEEDS_PAYMENT", "allocations", message);
    }
    const paymentType = PAYMENT_TYPES[party.kind].payment;
    return this.once(key, paymentType, { party, amount, targets, money }, async (tx, scope, timezone) => {
      const open = await this.allocations.lockTargets(tx, scope.tenantId, party.kind, targets);
      return this.save(
        tx,
        scope,
        party,
        paymentType,
        exact(amount),
        { ...money, timezone },
        {
          parts: targets,
          check: () => assertAvailable("allocations", party.id, targets, open),
          allocations: (id) =>
            targets.map((target) => ({
              source: { type: "PAYMENT", id },
              target: { type: target.type, id: target.id },
              amount: exact(target.amount),
              // It starts when both exist.
              date: latest(money.paymentDate, fromDate(open.get(keyOf(target))!.date)),
            })),
        },
      );
    });
  }

  /** Pays credit back. The refund names all that it pays out, so it never exceeds what there is (BR-20). */
  async refund(party: Party, { credits, ...money }: Money & { credits: Credits }, key: string) {
    assertMayViewAmounts(party.kind);
    assertDistinct("credits", credits);
    const amount = total(credits);
    if (!fits(amount, 2)) throw invalid("AMOUNT_TOO_HIGH", "credits", "The total is too high");
    const paymentType = PAYMENT_TYPES[party.kind].refund;
    return this.once(key, paymentType, { party, credits, money }, async (tx, scope, timezone) => {
      const left = await this.allocations.lockSources(tx, scope.tenantId, party.kind, credits);
      const owed = await this.allocations.owedForReturned(tx, scope.tenantId, party.kind, credits);
      return this.save(
        tx,
        scope,
        party,
        paymentType,
        amount,
        { ...money, timezone },
        {
          parts: credits,
          check: () => {
            assertAvailable("credits", party.id, credits, left);
            assertNotOwed(credits, owed);
            if ([...left.values()].some(({ date }) => fromDate(date) > money.paymentDate)) {
              const message = "The refund must not be dated before the credits that it pays out";
              throw invalid("REFUND_BEFORE_CREDIT", "paymentDate", message);
            }
          },
          allocations: (id) =>
            credits.map((credit) => ({
              source: { type: credit.type, id: credit.id },
              target: { type: "PAYMENT", id },
              amount: exact(credit.amount),
              date: money.paymentDate,
            })),
        },
      );
    });
  }

  /**
   * Takes a whole payment back today, for example after a bounced cheque. Its invoices are unpaid again, or
   * its credits available again. What it covered of a refund is owed again, because that money stays paid out (AD-67).
   * The year of the payment may be closed: only the current one changes.
   *
   * @param moneyReturned Needed for a refund: its money came back, or was never paid out. Otherwise the reversal
   * would hide that the customer or supplier still has it.
   * @param moneyMoved Needed for a payment from before the opening balance of its account (CB-24).
   */
  async reverse(
    id: string,
    reason: string,
    { moneyReturned = false, moneyMoved }: { moneyReturned?: boolean; moneyMoved?: boolean } = {},
  ): Promise<PaymentDetails> {
    return this.database.post(async (tx, scope) => {
      const { tenantId, userId } = scope;
      const { timezone } = await this.tenants.documentSettings(tx, { lock: true });
      const find = () => tx.payment.findFirst({ where: { tenantId, id }, select: PAYMENT });
      const found = await find();
      if (!found) throw notFound();
      const { party, paymentType, paymentNumber } = view(found);
      assertMayViewAmounts(party.kind);
      const isRefund = paymentType === PAYMENT_TYPES[party.kind].refund;
      const findActive = () =>
        tx.paymentAllocation.findMany({
          where: { tenantId, releasedAt: null, OR: [{ sourcePaymentId: id }, { targetRefundId: id }] },
          select: ALLOCATION,
          orderBy: { id: "asc" },
        });
      const lockCredits = (rows: AllocationRow[]) => {
        const sources = rows.map((row) => viewAllocation(row).source);
        return this.allocations.lockSources(tx, tenantId, party.kind, sources);
      };
      // Credits are locked before the refund that they cover, as everywhere.
      if (isRefund) await lockCredits(await findActive());
      await tx.$queryRaw`
        SELECT 1 FROM payments WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR UPDATE`;
      if ((await find())!.status !== "POSTED") {
        throw new ConflictException({ code: "PAYMENT_NOT_POSTED", message: "The payment is already reversed" });
      }
      if (isRefund && !moneyReturned) {
        const message =
          "A refund is reversed only if its money came back or was never paid out. Send confirmMoneyReturned if so";
        throw new ConflictException({ code: "REFUND_NOT_RETURNED", message });
      }
      const active = await findActive();
      // For a refund, again: one more may have covered it since.
      if (isRefund) await lockCredits(active);
      else {
        const targets = active.map((row) => viewAllocation(row).target);
        await this.allocations.lockTargets(tx, tenantId, party.kind, targets);
      }

      const reversedAt = new Date();
      const date = today(timezone, reversedAt);
      await this.dates.yearForPosting(tx, tenantId, timezone, "date", date);
      const description = `Reversed ${DESCRIPTIONS[paymentType].toLowerCase()} ${paymentNumber}`;
      await this.ledger.reverse(tx, scope, { party, source: { paymentId: id }, date, description });
      const asked = await this.accounts.reverse(tx, scope, { paymentId: id }, date, moneyMoved);
      await this.allocations.release(tx, scope, active, reason);
      await tx.payment.update({
        where: { id, tenantId },
        data: { status: "REVERSED", reversedAt, reversedById: userId, reversalReason: reason },
        select: { id: true },
      });
      await this.audit.record(tx, {
        action: "payment.reverse",
        entityType: "payment",
        entityId: id,
        before: { status: "POSTED", allocations: active.map(auditValues) },
        after: { status: "REVERSED", reason, date, ...(isRefund && { moneyReturned }), ...(asked && { moneyMoved }) },
      });
      return this.find(tx, tenantId, id);
    });
  }

  private async once(
    key: string,
    paymentType: PaymentType,
    request: unknown,
    work: (tx: TenantClient, scope: TenantScope, timezone: string) => Promise<string>,
  ): Promise<PaymentDetails> {
    return this.database.post(async (tx, scope) => {
      const id = await this.idempotency.once(tx, scope, key, ACTIONS[paymentType], request, async () => {
        const { timezone } = await this.tenants.documentSettings(tx, { lock: true });
        return work(tx, scope, timezone);
      });
      return this.find(tx, scope.tenantId, id);
    });
  }

  /**
   * Saves a payment, its entries in the ledger and in the account, and its allocations. What it settles or pays out is
   * already locked.
   */
  private async save(
    tx: TenantClient,
    scope: TenantScope,
    party: Party,
    paymentType: PaymentType,
    amount: Decimal,
    {
      paymentDate,
      paymentMethodId,
      financialAccountId,
      referenceNumber = null,
      chequeDate = null,
      notes = null,
      timezone,
      confirmDuplicate,
      confirmNegativeBalance,
    }: Money & { timezone: string },
    settles: { parts: Part[]; check: () => void; allocations: (paymentId: string) => NewAllocation[] },
  ): Promise<string> {
    const { tenantId, userId } = scope;
    const year = await this.dates.yearForPosting(tx, tenantId, timezone, "paymentDate", paymentDate);
    // One payment of a party at a time, so that the second of two equal ones finds the first.
    if (!(await this.ledger.identify(tx, tenantId, party, { lock: true }))) {
      throw invalid("PARTY_NOT_AVAILABLE", `${party.kind}Id`, `The business has no such ${party.kind}`);
    }
    settles.check();
    const method = await this.methods.findActive(tx, tenantId, paymentMethodId);
    if (!method) {
      const message = "The business has no such active payment method";
      throw invalid("PAYMENT_METHOD_NOT_AVAILABLE", "paymentMethodId", message);
    }
    assertChequeDetails(method.kind, { paymentDate, referenceNumber, chequeDate });
    const values = {
      paymentType,
      ...(party.kind === "customer" ? { customerId: party.id } : { supplierId: party.id }),
      paymentDate: toDate(paymentDate),
      amount,
      paymentMethodId,
      referenceNumber,
    };
    const similar = await this.similar(tx, tenantId, values, method);
    if (similar && confirmDuplicate !== true) {
      const message = `${similar} looks the same. Send confirmDuplicate if this is another payment`;
      throw new ConflictException({ code: "POSSIBLE_DUPLICATE", message });
    }

    const direction = DIRECTIONS[paymentType];
    const account = await this.accounts.choose(tx, tenantId, method, financialAccountId, direction);
    const negative =
      direction === "OUT" &&
      (await this.accounts.assertCashLeft(
        tx,
        tenantId,
        account,
        { date: paymentDate, amount },
        confirmNegativeBalance,
      ));

    const paymentNumber = await this.numbers.next(tx, tenantId, paymentType, year);
    const { id } = await tx.payment.create({
      data: {
        ...values,
        tenantId,
        paymentNumber,
        financialAccountId: account.id,
        financialYearId: year.id,
        chequeDate: chequeDate === null ? null : toDate(chequeDate),
        notes,
        createdById: userId,
      },
      select: { id: true },
    });
    const description = `${DESCRIPTIONS[paymentType]} ${paymentNumber}`;
    await this.ledger.postPayment(tx, scope, {
      ...{ party, paymentId: id, paymentType, amount, description },
      date: paymentDate,
    });
    await this.accounts.post(tx, scope, {
      ...{ direction, amount, referenceNumber, accountId: account.id, date: paymentDate, type: paymentType },
      documentNumber: paymentNumber,
      uniqueReference: isUniqueReference(method.kind),
      source: { paymentId: id },
    });
    await this.allocations.write(tx, scope, settles.allocations(id));
    await this.audit.record(tx, {
      action: ACTIONS[paymentType],
      entityType: "payment",
      entityId: id,
      after: {
        ...{ paymentNumber, partyKind: party.kind, partyId: party.id, amount: amount.toFixed(), paymentDate },
        ...{ paymentMethodId, financialAccountId: account.id, referenceNumber, chequeDate, notes },
        allocations: settles.parts.map((part) => ({ type: part.type, id: part.id, amount: part.amount })),
        ...(similar && { confirmedDuplicateOf: similar }),
        ...(negative && { confirmedNegativeBalance: true }),
      },
    });
    return id;
  }

  /** The number of a payment that may be the same one, or of any document with the same UPI or bank reference. */
  private async similar(
    tx: TenantClient,
    tenantId: string,
    values: Pick<
      Prisma.PaymentUncheckedCreateInput,
      "paymentType" | "customerId" | "supplierId" | "paymentDate" | "amount" | "paymentMethodId" | "referenceNumber"
    >,
    { kind }: LockedPaymentMethod,
  ): Promise<string | undefined> {
    const { paymentType, referenceNumber, ...rest } = values;
    const reference = referenceNumber
      ? ({ equals: referenceNumber.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" } as const)
      : null;
    if (referenceNumber && isUniqueReference(kind)) {
      const found = await this.accounts.findReference(tx, tenantId, referenceNumber);
      if (found) return found;
    }
    const found = await tx.payment.findFirst({
      where: {
        ...(rest as Prisma.PaymentWhereInput),
        ...{ tenantId, status: "POSTED", paymentType, referenceNumber: reference },
      },
      select: { paymentNumber: true },
      orderBy: { id: "desc" },
    });
    return found?.paymentNumber;
  }

  private async find(tx: TenantClient, tenantId: string, id: string): Promise<PaymentDetails> {
    const row = await tx.payment.findFirst({ where: { tenantId, id }, select: PAYMENT });
    if (!row) throw notFound();
    const allocations = await tx.paymentAllocation.findMany({
      where: { tenantId, OR: [{ sourcePaymentId: id }, { targetRefundId: id }] },
      select: ALLOCATION,
      orderBy: { id: "asc" },
    });
    return { ...view(row), allocations: allocations.map(viewAllocation) };
  }
}

function view({ customer, supplier, paymentDate, chequeDate, amount, allocatedAmount, ...row }: Row): Payment {
  const party = customer
    ? { kind: "customer" as const, id: customer.id, code: customer.customerCode, name: customer.name }
    : { kind: "supplier" as const, id: supplier!.id, code: supplier!.supplierCode, name: supplier!.name };
  const unallocatedAmount = row.status === "POSTED" ? exact(amount).minus(allocatedAmount) : ZERO;
  return {
    ...row,
    party,
    paymentDate: fromDate(paymentDate),
    chequeDate: chequeDate && fromDate(chequeDate),
    ...(mayViewAmounts(party.kind) && { amount, allocatedAmount, unallocatedAmount }),
  };
}

const latest = (a: BusinessDate, b: BusinessDate): BusinessDate => (a > b ? a : b);

const notFound = () => new NotFoundException({ code: "PAYMENT_NOT_FOUND", message: "Payment not found" });
