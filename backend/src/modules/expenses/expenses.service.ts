import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { type BusinessDate, fromDate, toDate, today } from "../../common/business-date.ts";
import { type Decimal, ZERO, exact } from "../../common/decimal.ts";
import { invalid } from "../../common/errors.ts";
import { type TenantClient, TenantDatabase } from "../../database/tenant-database.ts";
import { containsText } from "../../database/text-filter.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import { AuditService, auditValues } from "../audit/index.ts";
import { AccountPostingsService, isUniqueReference } from "../cash-bank/index.ts";
import {
  DocumentDatesService,
  DocumentNumbersService,
  IdempotencyService,
  type LockedPaymentMethod,
  PaymentMethodsService,
  assertChequeDetails,
} from "../settings/index.ts";
import { TenantsService } from "../tenants/index.ts";
import type { CreateExpenseDto, ListExpensesDto } from "./dto/expense.dto.ts";
import { ExpenseCategoriesService } from "./expense-categories.service.ts";
import { gstOf } from "./expense-rules.ts";

const EXPENSE = {
  id: true,
  expenseNumber: true,
  expenseDate: true,
  billDate: true,
  category: { select: { id: true, name: true } },
  amount: true,
  paymentMethod: { select: { id: true, name: true, kind: true } },
  financialAccount: { select: { id: true, name: true, kind: true } },
  payeeName: true,
  payeeGstin: true,
  billNumber: true,
  taxableAmount: true,
  cgstAmount: true,
  sgstAmount: true,
  igstAmount: true,
  roundOff: true,
  referenceNumber: true,
  chequeDate: true,
  description: true,
  notes: true,
  status: true,
  reversedAt: true,
  reversedById: true,
  reversalReason: true,
  createdAt: true,
  createdById: true,
} satisfies Prisma.ExpenseSelect;
type Row = Prisma.ExpenseGetPayload<{ select: typeof EXPENSE }>;

export type Expense = Omit<Row, "expenseDate" | "billDate" | "chequeDate"> & {
  /** The day of payment. */
  expenseDate: BusinessDate;
  /** The date on the bill. Null if it was not entered, and never the day of payment instead. */
  billDate: BusinessDate | null;
  chequeDate: BusinessDate | null;
};

type Values = Omit<
  Prisma.ExpenseUncheckedCreateInput,
  "id" | "tenantId" | "expenseNumber" | "financialYearId" | "financialAccountId" | "createdById"
>;

/**
 * What the business spends besides goods. An expense is recorded when it is paid (CB-09), counts at once, is never
 * edited (CB-16), and never touches the ledger of a supplier.
 */
@Injectable()
export class ExpensesService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly tenants: TenantsService,
    private readonly dates: DocumentDatesService,
    private readonly numbers: DocumentNumbersService,
    private readonly methods: PaymentMethodsService,
    private readonly idempotency: IdempotencyService,
    private readonly categories: ExpenseCategoriesService,
    private readonly accounts: AccountPostingsService,
    private readonly audit: AuditService,
  ) {}

  async list(query: ListExpensesDto): Promise<{ rows: Expense[]; total: number; amount: Decimal }> {
    const { search, categoryId, paymentMethodId, financialAccountId, status } = query;
    const { expenseDateFrom, expenseDateTo, billDateFrom, billDateTo, sortBy, sortOrder, page, pageSize } = query;
    return this.database.run(async (tx, { tenantId }) => {
      const matches = search ? containsText(search) : undefined;
      const between = (from?: BusinessDate, to?: BusinessDate) =>
        from || to ? { gte: from && toDate(from), lte: to && toDate(to) } : undefined;
      const where: Prisma.ExpenseWhereInput = {
        ...{ tenantId, categoryId, paymentMethodId, financialAccountId, status },
        expenseDate: between(expenseDateFrom, expenseDateTo),
        billDate: between(billDateFrom, billDateTo),
        ...(matches && {
          OR: [
            { expenseNumber: matches },
            { payeeName: matches },
            { billNumber: matches },
            { referenceNumber: matches },
            { description: matches },
          ],
        }),
      };
      const rows = await tx.expense.findMany({
        where,
        select: EXPENSE,
        orderBy: [
          sortBy === "billDate" ? { billDate: { sort: sortOrder, nulls: "last" } } : { expenseDate: sortOrder },
          { id: sortOrder },
        ],
        skip: (page - 1) * pageSize,
        take: pageSize,
      });
      const { _sum } = await tx.expense.aggregate({
        where: { AND: [where, { status: "POSTED" }] },
        _sum: { amount: true },
      });
      return { rows: rows.map(view), total: await tx.expense.count({ where }), amount: _sum.amount ?? ZERO };
    });
  }

  async get(id: string): Promise<Expense> {
    return this.database.run((tx, { tenantId }) => this.find(tx, tenantId, id));
  }

  async create(request: CreateExpenseDto, key: string): Promise<Expense> {
    const { expenseDate, billDate = null, chequeDate = null, referenceNumber = null } = request;
    const gst = gstOf(request);
    const amount = exact(request.amount);
    return this.database.post(async (tx, scope) => {
      const { tenantId, userId } = scope;
      const id = await this.idempotency.once(tx, scope, key, "expense.create", request, async () => {
        const { timezone } = await this.tenants.documentSettings(tx, { lock: true });
        const year = await this.dates.yearForPosting(tx, tenantId, timezone, "expenseDate", expenseDate);
        // Only the day of payment is limited to the last days: a bill may be much older.
        if (billDate !== null) this.dates.assertNotInFuture(timezone, { billDate });
        if (!(await this.categories.lockActive(tx, tenantId, request.categoryId))) {
          const message = "The business has no such active expense category";
          throw invalid("EXPENSE_CATEGORY_NOT_AVAILABLE", "categoryId", message);
        }
        const method = await this.methods.findActive(tx, tenantId, request.paymentMethodId);
        if (!method) {
          const message = "The business has no such active payment method";
          throw invalid("PAYMENT_METHOD_NOT_AVAILABLE", "paymentMethodId", message);
        }
        assertChequeDetails(method.kind, { paymentDate: expenseDate, referenceNumber, chequeDate });
        const values: Values = {
          expenseDate: toDate(expenseDate),
          billDate: billDate && toDate(billDate),
          categoryId: request.categoryId,
          amount,
          paymentMethodId: method.id,
          payeeName: request.payeeName ?? null,
          payeeGstin: request.payeeGstin ?? null,
          billNumber: request.billNumber ?? null,
          ...gst,
          referenceNumber,
          chequeDate: chequeDate && toDate(chequeDate),
          description: request.description ?? null,
          notes: request.notes ?? null,
        };
        const similar = await this.similar(tx, tenantId, values, method);
        if (similar && request.confirmDuplicate !== true) {
          const message = `${similar} looks the same. Send confirmDuplicate if this is another expense`;
          throw new ConflictException({ code: "POSSIBLE_DUPLICATE", message });
        }
        const account = await this.accounts.choose(tx, tenantId, method, request.financialAccountId, "OUT");
        const payout = { date: expenseDate, amount };
        const { confirmNegativeBalance } = request;
        const negative = await this.accounts.assertCashLeft(tx, tenantId, account, payout, confirmNegativeBalance);

        const expenseNumber = await this.numbers.next(tx, tenantId, "EXPENSE", year);
        const { id } = await tx.expense.create({
          data: {
            ...{ ...values, tenantId, expenseNumber, financialYearId: year.id, financialAccountId: account.id },
            createdById: userId,
          },
          select: { id: true },
        });
        await this.accounts.post(tx, scope, {
          ...{ amount, referenceNumber, accountId: account.id, date: expenseDate },
          type: "EXPENSE",
          direction: "OUT",
          documentNumber: expenseNumber,
          uniqueReference: isUniqueReference(method.kind),
          source: { expenseId: id },
        });
        await this.audit.record(tx, {
          action: "expense.create",
          entityType: "expense",
          entityId: id,
          after: {
            ...auditValues({ ...values, ...gst, amount }),
            ...{ expenseNumber, expenseDate, billDate, chequeDate, financialAccountId: account.id },
            ...(similar && { confirmedDuplicateOf: similar }),
            ...(negative && { confirmedNegativeBalance: true }),
          } as Prisma.InputJsonObject,
        });
        return id;
      });
      return this.find(tx, tenantId, id);
    });
  }

  /** Takes the whole expense back today. Its year may be closed: only the current one changes. */
  async reverse(id: string, reason: string, moneyMoved?: boolean): Promise<Expense> {
    return this.database.post(async (tx, scope) => {
      const { tenantId, userId } = scope;
      const { timezone } = await this.tenants.documentSettings(tx, { lock: true });
      const [current] = await tx.$queryRaw<{ status: string }[]>`
        SELECT status::text FROM expenses WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR UPDATE`;
      if (!current) throw notFound();
      if (current.status !== "POSTED") {
        throw new ConflictException({ code: "EXPENSE_NOT_POSTED", message: "The expense is already reversed" });
      }
      const reversedAt = new Date();
      const date = today(timezone, reversedAt);
      await this.dates.yearForPosting(tx, tenantId, timezone, "date", date);
      const asked = await this.accounts.reverse(tx, scope, { expenseId: id }, date, moneyMoved);
      await tx.expense.update({
        where: { id, tenantId },
        data: { status: "REVERSED", reversedAt, reversedById: userId, reversalReason: reason },
        select: { id: true },
      });
      await this.audit.record(tx, {
        action: "expense.reverse",
        entityType: "expense",
        entityId: id,
        before: { status: "POSTED" },
        after: { status: "REVERSED", reason, date, ...(asked && { moneyMoved }) },
      });
      return this.find(tx, tenantId, id);
    });
  }

  /**
   * The number of a document that may be the same one: an equal expense, or anything with the same UPI or bank
   * reference (CB-28). A bill that also has items without GST is entered as two expenses, which are not the same even
   * if one transfer paid both.
   */
  private async similar(
    tx: TenantClient,
    tenantId: string,
    values: Values,
    { kind }: LockedPaymentMethod,
  ): Promise<string | undefined> {
    const { billNumber, billDate, expenseDate, paymentMethodId, referenceNumber, payeeName } = values;
    const hasGst = values.taxableAmount != null;
    if (referenceNumber && isUniqueReference(kind)) {
      const otherPart = billNumber
        ? await tx.expense.findMany({
            where: {
              ...{ tenantId, billDate, expenseDate, paymentMethodId, status: "POSTED" },
              billNumber: same(billNumber),
              taxableAmount: hasGst ? null : { not: null },
            },
            select: { id: true },
          })
        : [];
      const except = otherPart.map(({ id }) => id);
      const found = await this.accounts.findReference(tx, tenantId, referenceNumber, except);
      if (found) return found;
    }
    // The second of two equal expenses waits here for the first.
    await this.accounts.serialize(tx, `${tenantId}/expense/${values.categoryId}`);
    const equal = await tx.expense.findFirst({
      where: {
        ...{ tenantId, expenseDate, billDate, paymentMethodId, status: "POSTED" },
        ...{ categoryId: values.categoryId, amount: values.amount as Decimal },
        payeeName: same(payeeName),
        billNumber: same(billNumber),
        referenceNumber: same(referenceNumber),
        taxableAmount: hasGst ? { not: null } : null,
      },
      select: { expenseNumber: true },
      orderBy: { id: "desc" },
    });
    return equal?.expenseNumber;
  }

  private async find(tx: TenantClient, tenantId: string, id: string): Promise<Expense> {
    const row = await tx.expense.findFirst({ where: { tenantId, id }, select: EXPENSE });
    if (!row) throw notFound();
    return view(row);
  }
}

/** Equal text, ignoring case. Prisma does not escape the wildcards of LIKE. */
const same = (text: string | null | undefined) =>
  text ? ({ equals: text.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" } as const) : null;

const view = ({ expenseDate, billDate, chequeDate, ...row }: Row): Expense => ({
  ...row,
  expenseDate: fromDate(expenseDate),
  billDate: billDate && fromDate(billDate),
  chequeDate: chequeDate && fromDate(chequeDate),
});

const notFound = () => new NotFoundException({ code: "EXPENSE_NOT_FOUND", message: "Expense not found" });
