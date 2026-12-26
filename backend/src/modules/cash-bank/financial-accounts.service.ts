import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { type BusinessDate, fromDate } from "../../common/business-date.ts";
import { type Decimal, exact } from "../../common/decimal.ts";
import { conflict, invalid } from "../../common/errors.ts";
import { type TenantClient, TenantDatabase } from "../../database/tenant-database.ts";
import { violatedIndex } from "../../database/unique-violation.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import type { AccountEntryType, MoneyDirection, RecordStatus } from "../../generated/prisma/enums.ts";
import { AuditService, auditValues, changedValues } from "../audit/index.ts";
import { PaymentMethodsService } from "../settings/index.ts";
import { type AccountName, AccountPostingsService, notAvailable } from "./account-postings.service.ts";
import { fitsMethod } from "./account-rules.ts";
import type {
  AccountStatementQueryDto,
  CreateFinancialAccountDto,
  ListFinancialAccountsDto,
  UpdateFinancialAccountDto,
} from "./dto/financial-account.dto.ts";

const ACCOUNT = {
  id: true,
  name: true,
  kind: true,
  bankName: true,
  accountNumberLast4: true,
  notes: true,
  status: true,
  defaultFor: {
    select: { paymentMethod: { select: { id: true, name: true } } },
    orderBy: { paymentMethodId: "asc" },
  },
  createdAt: true,
  createdById: true,
  updatedAt: true,
  updatedById: true,
} satisfies Prisma.FinancialAccountSelect;
type Row = Prisma.FinancialAccountGetPayload<{ select: typeof ACCOUNT }>;

/** Without its balance, which needs a permission of its own. */
export type FinancialAccount = Omit<Row, "defaultFor"> & {
  /** The payment methods that use it unless the user names another account. */
  defaultFor: { id: string; name: string }[];
};

export type FinancialAccountWithBalance = FinancialAccount & {
  balance: Decimal;
  /** Entries before its date do not count. */
  openingBalance: { id: string; date: BusinessDate; direction: MoneyDirection; amount: Decimal } | null;
};

/** What a form for a payment or expense needs. */
export type AccountOption = AccountName & { defaultForMethodIds: string[] };

export interface AccountStatementEntry {
  id: string;
  date: BusinessDate;
  type: AccountEntryType;
  moneyIn: Decimal;
  moneyOut: Decimal;
  /** False before the opening balance, which already contains the entry. */
  counted: boolean;
  /** After this entry. Null if it does not count. */
  balance: Decimal | null;
  documentNumber: string;
  referenceNumber: string | null;
  /** That of the original, for a reversal. */
  document: { type: string; id: string };
  createdAt: Date;
}

export interface AccountStatement {
  account: AccountName;
  dateFrom: BusinessDate | null;
  dateTo: BusinessDate | null;
  /** Before the first date and after the last one, whatever page was asked for. Only what counts. */
  openingBalance: Decimal;
  totalMoneyIn: Decimal;
  totalMoneyOut: Decimal;
  closingBalance: Decimal;
  entries: AccountStatementEntry[];
}

/** Cash drawers and bank accounts. Documents refer to them, so they are deactivated and never deleted. */
@Injectable()
export class FinancialAccountsService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly postings: AccountPostingsService,
    private readonly methods: PaymentMethodsService,
    private readonly audit: AuditService,
  ) {}

  /** All of them, as a business has only a few. */
  async list({ kind, status }: ListFinancialAccountsDto): Promise<FinancialAccountWithBalance[]> {
    return this.database.run(async (tx, { tenantId }) => {
      const rows = await tx.financialAccount.findMany({
        where: { tenantId, kind, status },
        select: ACCOUNT,
        orderBy: [{ name: "asc" }, { id: "asc" }],
      });
      return this.withBalances(tx, tenantId, rows);
    });
  }

  async get(id: string): Promise<FinancialAccountWithBalance> {
    return this.database.run(async (tx, { tenantId }) => {
      const row = await tx.financialAccount.findFirst({ where: { tenantId, id }, select: ACCOUNT });
      if (!row) throw notFound();
      return (await this.withBalances(tx, tenantId, [row]))[0]!;
    });
  }

  /** The active accounts by name. No balance and no bank details. */
  async options(): Promise<AccountOption[]> {
    return this.database.run(async (tx, { tenantId }) => {
      const rows = await tx.financialAccount.findMany({
        where: { tenantId, status: "ACTIVE" },
        select: {
          id: true,
          name: true,
          kind: true,
          defaultFor: { select: { paymentMethodId: true }, orderBy: { paymentMethodId: "asc" } },
        },
        orderBy: [{ name: "asc" }, { id: "asc" }],
      });
      return rows.map(({ defaultFor, ...account }) => ({
        ...account,
        defaultForMethodIds: defaultFor.map(({ paymentMethodId }) => paymentMethodId),
      }));
    });
  }

  async create(request: CreateFinancialAccountDto): Promise<FinancialAccount> {
    const { name, kind, bankName = null, accountNumberLast4 = null, notes = null } = request;
    const values = { name, kind, bankName, accountNumberLast4, notes };
    assertBankDetails(kind, values);
    return this.database.run(async (tx, { tenantId, userId }) => {
      const row = await refuseSameName(
        tx.financialAccount.create({
          data: { ...values, tenantId, createdById: userId, updatedById: userId },
          select: ACCOUNT,
        }),
      );
      await this.audit.record(tx, {
        action: "financial-account.create",
        entityType: "financial_account",
        entityId: row.id,
        after: { ...auditValues(values), status: row.status },
      });
      return view(row);
    });
  }

  /** The kind stays: payments chose the account because of it. */
  async update(id: string, request: UpdateFinancialAccountDto): Promise<FinancialAccount> {
    return this.change(id, "update", request);
  }

  /**
   * Only with nothing in it, so that no money disappears from the active accounts (CB-04), and not while an active
   * payment method uses it by default (CB-05).
   */
  async setStatus(id: string, status: RecordStatus): Promise<FinancialAccount> {
    return this.change(id, status === "ACTIVE" ? "activate" : "deactivate", { status });
  }

  /** The account that this payment method uses from now on. */
  async setDefault(paymentMethodId: string, financialAccountId: string): Promise<FinancialAccount> {
    return this.database.run(async (tx, { tenantId, userId }) => {
      // One change of a method at a time.
      const method = await this.methods.findActive(tx, tenantId, paymentMethodId, { exclusive: true });
      if (!method) {
        const message = "The business has no such active payment method";
        throw invalid("PAYMENT_METHOD_NOT_AVAILABLE", "paymentMethodId", message);
      }
      const wanted = [{ id: financialAccountId, use: "IN" as const }];
      const account = (await this.postings.lock(tx, tenantId, wanted)).get(financialAccountId);
      if (account?.status !== "ACTIVE") throw notAvailable("financialAccountId");
      if (!fitsMethod(method.kind, account.kind)) {
        const message = `${method.name} needs a ${method.kind === "CASH" ? "cash" : "bank"} account`;
        throw invalid("ACCOUNT_KIND_NOT_ALLOWED", "financialAccountId", message);
      }
      const where = { tenantId_paymentMethodId: { tenantId, paymentMethodId } };
      const current = await tx.paymentMethodAccount.findUnique({ where, select: { financialAccountId: true } });
      if (current?.financialAccountId !== financialAccountId) {
        await tx.paymentMethodAccount.upsert({
          where,
          create: { tenantId, paymentMethodId, financialAccountId, createdById: userId, updatedById: userId },
          update: { financialAccountId, updatedById: userId },
          select: { id: true },
        });
        await this.audit.record(tx, {
          action: "financial-account.set-default",
          entityType: "payment_method",
          entityId: paymentMethodId,
          before: { financialAccountId: current?.financialAccountId ?? null },
          after: { financialAccountId },
        });
      }
      return view(
        await tx.financialAccount.findUniqueOrThrow({ where: { id: financialAccountId, tenantId }, select: ACCOUNT }),
      );
    });
  }

  /** What happened in the account between two dates, oldest first. A day starts with its opening balance. */
  async statement(
    id: string,
    query: AccountStatementQueryDto,
  ): Promise<{ statement: AccountStatement; total: number }> {
    const { dateFrom, dateTo, page, pageSize } = query;
    return this.database.run(async (tx, { tenantId }) => {
      const account = await tx.financialAccount.findFirst({
        where: { tenantId, id },
        select: {
          id: true,
          name: true,
          kind: true,
          adjustments: {
            where: { adjustmentType: "OPENING_BALANCE", status: "POSTED" },
            select: { adjustmentDate: true },
          },
        },
      });
      if (!account) throw notFound();
      const { adjustments, ...name } = account;
      const opensOn = adjustments[0] ? fromDate(adjustments[0].adjustmentDate) : "0001-01-01";
      const from = dateFrom ?? "0001-01-01";
      const to = dateTo ?? "9999-12-31";
      const [totals] = await tx.$queryRaw<
        { opening: Decimal; in: Decimal; out: Decimal; closing: Decimal; total: number }[]
      >`
        SELECT coalesce(sum(money_in - money_out) FILTER (WHERE counted AND entry_date < ${from}::date), 0) AS opening,
          coalesce(sum(money_in) FILTER (WHERE counted AND entry_date >= ${from}::date), 0) AS in,
          coalesce(sum(money_out) FILTER (WHERE counted AND entry_date >= ${from}::date), 0) AS out,
          coalesce(sum(money_in - money_out) FILTER (WHERE counted), 0) AS closing,
          (count(*) FILTER (WHERE entry_date >= ${from}::date))::int AS total
        FROM (
          SELECT *, entry_date >= ${opensOn}::date AS counted FROM account_entries
          WHERE tenant_id = ${tenantId}::uuid AND financial_account_id = ${id}::uuid AND entry_date <= ${to}::date
        ) e`;
      const rows = await tx.$queryRaw<
        (Omit<AccountStatementEntry, "document" | "date"> & { date: Date; documentType: string; documentId: string })[]
      >`
        SELECT * FROM (
          SELECT e.id, e.entry_date AS date, e.entry_type::text AS type, e.money_in AS "moneyIn",
            e.money_out AS "moneyOut", e.counted, e.document_number AS "documentNumber",
            e.reference_number AS "referenceNumber", e.created_at AS "createdAt", e.posting_seq,
            s.entry_type <> 'OPENING_BALANCE' AS later,
            CASE WHEN s.payment_id IS NOT NULL THEN 'PAYMENT' WHEN s.expense_id IS NOT NULL THEN 'EXPENSE'
              WHEN s.account_transfer_id IS NOT NULL THEN 'ACCOUNT_TRANSFER' ELSE 'ACCOUNT_ADJUSTMENT'
              END AS "documentType",
            coalesce(s.payment_id, s.expense_id, s.account_transfer_id, s.account_adjustment_id) AS "documentId",
            CASE WHEN e.counted THEN sum(e.money_in - e.money_out) FILTER (WHERE e.counted)
              OVER (ORDER BY e.entry_date, s.entry_type <> 'OPENING_BALANCE', e.posting_seq) END AS balance
          FROM (
            SELECT *, entry_date >= ${opensOn}::date AS counted FROM account_entries
            WHERE tenant_id = ${tenantId}::uuid AND financial_account_id = ${id}::uuid
          ) e
          JOIN account_entries s ON s.tenant_id = e.tenant_id AND s.financial_account_id = e.financial_account_id
            AND s.id = coalesce(e.reverses_entry_id, e.id)
        ) x
        WHERE date BETWEEN ${from}::date AND ${to}::date
        ORDER BY date, later, posting_seq LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;
      return {
        statement: {
          account: name,
          dateFrom: dateFrom ?? null,
          dateTo: dateTo ?? null,
          openingBalance: totals!.opening,
          totalMoneyIn: totals!.in,
          totalMoneyOut: totals!.out,
          closingBalance: totals!.closing,
          entries: rows.map((row) => ({
            id: row.id,
            date: fromDate(row.date),
            type: row.type,
            moneyIn: row.moneyIn,
            moneyOut: row.moneyOut,
            counted: row.counted,
            balance: row.balance && exact(row.balance),
            documentNumber: row.documentNumber,
            referenceNumber: row.referenceNumber,
            document: { type: row.documentType, id: row.documentId },
            createdAt: row.createdAt,
          })),
        },
        total: totals!.total,
      };
    });
  }

  private async change(
    id: string,
    action: "update" | "activate" | "deactivate",
    requested: UpdateFinancialAccountDto & { status?: RecordStatus },
  ): Promise<FinancialAccount> {
    return this.database.run(async (tx, { tenantId, userId }) => {
      const locked = (await this.postings.lock(tx, tenantId, [{ id, use: "CHANGE" }])).get(id);
      if (!locked) throw notFound();
      const current = await tx.financialAccount.findUniqueOrThrow({ where: { id, tenantId }, select: ACCOUNT });
      const { name, bankName, accountNumberLast4, notes, status } = current;
      const { before, after } = changedValues({ name, bankName, accountNumberLast4, notes, status }, requested);
      if (Object.keys(after).length === 0) return view(current);
      assertBankDetails(current.kind, { ...current, ...after });
      if (after.status === "INACTIVE") {
        if (
          await tx.paymentMethodAccount.count({
            where: { tenantId, financialAccountId: id, paymentMethod: { is: { status: "ACTIVE" } } },
          })
        ) {
          const message = "An active payment method uses this account by default. Give it another one first";
          throw new ConflictException({ code: "ACCOUNT_IS_DEFAULT", message });
        }
        if (!(await this.postings.balance(tx, tenantId, locked)).isZero()) {
          const message = "The balance of the account is not zero. Transfer the money first";
          throw new ConflictException({ code: "ACCOUNT_NOT_EMPTY", message });
        }
      }
      const row = await refuseSameName(
        tx.financialAccount.update({
          where: { id, tenantId },
          data: { ...after, updatedById: userId },
          select: ACCOUNT,
        }),
      );
      await this.audit.record(tx, {
        action: `financial-account.${action}`,
        entityType: "financial_account",
        entityId: id,
        before,
        after,
      });
      return view(row);
    });
  }

  private async withBalances(tx: TenantClient, tenantId: string, rows: Row[]): Promise<FinancialAccountWithBalance[]> {
    const ids = rows.map(({ id }) => id);
    const openings = await tx.accountAdjustment.findMany({
      where: { tenantId, financialAccountId: { in: ids }, adjustmentType: "OPENING_BALANCE", status: "POSTED" },
      select: { id: true, financialAccountId: true, adjustmentDate: true, direction: true, amount: true },
    });
    const balances = await tx.$queryRaw<{ id: string; balance: Decimal }[]>`
      SELECT e.financial_account_id AS id, sum(e.money_in - e.money_out) AS balance
      FROM account_entries e
      LEFT JOIN account_adjustments o ON o.tenant_id = e.tenant_id AND o.financial_account_id = e.financial_account_id
        AND o.adjustment_type = 'OPENING_BALANCE' AND o.status = 'POSTED'
      WHERE e.tenant_id = ${tenantId}::uuid AND e.financial_account_id = ANY(${ids}::uuid[])
        AND (o.id IS NULL OR e.entry_date >= o.adjustment_date)
      GROUP BY e.financial_account_id`;
    return rows.map((row) => {
      const opening = openings.find(({ financialAccountId }) => financialAccountId === row.id);
      return {
        ...view(row),
        balance: exact(balances.find(({ id }) => id === row.id)?.balance ?? 0),
        openingBalance: opening
          ? {
              id: opening.id,
              date: fromDate(opening.adjustmentDate),
              direction: opening.direction,
              amount: opening.amount,
            }
          : null,
      };
    });
  }
}

const view = ({ defaultFor, ...row }: Row): FinancialAccount => ({
  ...row,
  defaultFor: defaultFor.map(({ paymentMethod }) => paymentMethod),
});

function assertBankDetails(
  kind: Row["kind"],
  { bankName, accountNumberLast4 }: { bankName?: string | null; accountNumberLast4?: string | null },
): void {
  if (kind === "BANK" || (bankName == null && accountNumberLast4 == null)) return;
  const field = bankName == null ? "accountNumberLast4" : "bankName";
  throw invalid("BANK_DETAILS_NOT_ALLOWED", field, "Only a bank account has bank details");
}

async function refuseSameName<T>(write: Promise<T>): Promise<T> {
  try {
    return await write;
  } catch (error) {
    if (violatedIndex(error) !== "financial_accounts_tenant_id_name_key") throw error;
    const message = "Another cash or bank account, possibly an inactive one, has this name";
    throw conflict("ACCOUNT_NAME_EXISTS", "name", message);
  }
}

const notFound = () =>
  new NotFoundException({ code: "FINANCIAL_ACCOUNT_NOT_FOUND", message: "Cash or bank account not found" });
