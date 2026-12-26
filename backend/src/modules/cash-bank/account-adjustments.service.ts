import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { type BusinessDate, fromDate, toDate, today } from "../../common/business-date.ts";
import { exact } from "../../common/decimal.ts";
import { conflict, invalid } from "../../common/errors.ts";
import { type TenantClient, TenantDatabase } from "../../database/tenant-database.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import { AuditService } from "../audit/index.ts";
import { DocumentDatesService, DocumentNumbersService, IdempotencyService } from "../settings/index.ts";
import { TenantsService } from "../tenants/index.ts";
import { AccountPostingsService, type LockedAccount, notAvailable } from "./account-postings.service.ts";
import { assertAdjustment, assertOpening, directionOf } from "./account-rules.ts";
import type { CreateAccountAdjustmentDto, ListAccountAdjustmentsDto } from "./dto/account-transaction.dto.ts";

const ADJUSTMENT = {
  id: true,
  adjustmentNumber: true,
  adjustmentType: true,
  adjustmentDate: true,
  financialAccount: { select: { id: true, name: true, kind: true } },
  direction: true,
  amount: true,
  notes: true,
  status: true,
  reversedAt: true,
  reversedById: true,
  reversalReason: true,
  createdAt: true,
  createdById: true,
} satisfies Prisma.AccountAdjustmentSelect;
type Row = Prisma.AccountAdjustmentGetPayload<{ select: typeof ADJUSTMENT }>;

export type AccountAdjustment = Omit<Row, "adjustmentDate"> & { adjustmentDate: BusinessDate };

/**
 * Opening balances, and money that is neither a payment, an expense nor a transfer. None of it is income or expense of
 * the business (CB-23).
 */
@Injectable()
export class AccountAdjustmentsService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly tenants: TenantsService,
    private readonly dates: DocumentDatesService,
    private readonly numbers: DocumentNumbersService,
    private readonly idempotency: IdempotencyService,
    private readonly postings: AccountPostingsService,
    private readonly audit: AuditService,
  ) {}

  async list(query: ListAccountAdjustmentsDto): Promise<{ rows: AccountAdjustment[]; total: number }> {
    const { financialAccountId, adjustmentType, status, dateFrom, dateTo, sortOrder, page, pageSize } = query;
    return this.database.run(async (tx, { tenantId }) => {
      const where: Prisma.AccountAdjustmentWhereInput = {
        ...{ tenantId, financialAccountId, adjustmentType, status },
        adjustmentDate: { gte: dateFrom && toDate(dateFrom), lte: dateTo && toDate(dateTo) },
      };
      const rows = await tx.accountAdjustment.findMany({
        where,
        select: ADJUSTMENT,
        orderBy: [{ adjustmentDate: sortOrder }, { id: sortOrder }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      });
      return { rows: rows.map(view), total: await tx.accountAdjustment.count({ where }) };
    });
  }

  async get(id: string): Promise<AccountAdjustment> {
    return this.database.run((tx, { tenantId }) => this.find(tx, tenantId, id));
  }

  async create(request: CreateAccountAdjustmentDto, key: string): Promise<AccountAdjustment> {
    const { adjustmentType, adjustmentDate, financialAccountId, notes = null } = request;
    const amount = exact(request.amount);
    const direction = directionOf(adjustmentType, request.direction);
    assertAdjustment(adjustmentType, amount, notes);
    const isOpening = adjustmentType === "OPENING_BALANCE";
    return this.database.post(async (tx, scope) => {
      const { tenantId, userId } = scope;
      const id = await this.idempotency.once(tx, scope, key, "account-adjustment.create", request, async () => {
        const { timezone } = await this.tenants.documentSettings(tx, { lock: true });
        const year = await this.dates.yearForPosting(tx, tenantId, timezone, "adjustmentDate", adjustmentDate);
        const wanted = [{ id: financialAccountId, use: isOpening ? ("CHANGE" as const) : direction }];
        const account = (await this.postings.lock(tx, tenantId, wanted)).get(financialAccountId);
        if (account?.status !== "ACTIVE") throw notAvailable("financialAccountId");
        let negative = false;
        if (isOpening) {
          assertOpening(account.kind, direction, amount);
          await this.assertMayOpen(tx, tenantId, account, adjustmentDate);
          if (account.kind === "CASH") {
            const later = await this.postings.balance(tx, tenantId, { id: account.id, opensOn: adjustmentDate });
            negative = this.postings.assertNotNegative(later.plus(amount), request.confirmNegativeBalance);
          }
        } else if (direction === "OUT") {
          const payout = { date: adjustmentDate, amount };
          const { confirmNegativeBalance } = request;
          negative = await this.postings.assertCashLeft(tx, tenantId, account, payout, confirmNegativeBalance);
        }

        const adjustmentNumber = await this.numbers.next(tx, tenantId, "ACCOUNT_ADJUSTMENT", year);
        const { id } = await tx.accountAdjustment.create({
          data: {
            ...{ tenantId, adjustmentNumber, adjustmentType, financialAccountId, direction, amount, notes },
            adjustmentDate: toDate(adjustmentDate),
            financialYearId: year.id,
            createdById: userId,
          },
          select: { id: true },
        });
        await this.postings.post(tx, scope, {
          ...{ direction, amount, accountId: financialAccountId, date: adjustmentDate, type: adjustmentType },
          documentNumber: adjustmentNumber,
          source: { accountAdjustmentId: id },
        });
        await this.audit.record(tx, {
          action: "account-adjustment.create",
          entityType: "account_adjustment",
          entityId: id,
          after: {
            ...{ adjustmentNumber, adjustmentType, adjustmentDate, financialAccountId, direction },
            ...{ amount: amount.toFixed(), notes },
            ...(negative && { confirmedNegativeBalance: true }),
          },
        });
        return id;
      });
      return this.find(tx, tenantId, id);
    });
  }

  /**
   * Takes it back today. An opening balance is taken back on its own date, in a year that is still open, and can then
   * be entered again (CB-18). Until that is done, everything recorded for the account counts.
   */
  async reverse(id: string, reason: string, moneyMoved?: boolean): Promise<AccountAdjustment> {
    return this.database.post(async (tx, scope) => {
      const { tenantId, userId } = scope;
      const { timezone } = await this.tenants.documentSettings(tx, { lock: true });
      await tx.$queryRaw`
        SELECT 1 FROM account_adjustments WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR UPDATE`;
      const current = await tx.accountAdjustment.findFirst({
        where: { tenantId, id },
        select: { status: true, adjustmentType: true, financialAccountId: true, financialYearId: true },
      });
      if (!current) throw notFound();
      if (current.status !== "POSTED") {
        throw new ConflictException({ code: "ADJUSTMENT_NOT_POSTED", message: "The adjustment is already reversed" });
      }
      const reversedAt = new Date();
      const date = today(timezone, reversedAt);
      let asked = false;
      if (current.adjustmentType === "OPENING_BALANCE") {
        if (moneyMoved !== undefined) {
          const message = "An opening balance is corrected, and no money moves";
          throw invalid("MONEY_MOVED_NOT_APPLICABLE", "moneyMoved", message);
        }
        await this.dates.assertYearOpen(tx, tenantId, current.financialYearId);
        await this.postings.lock(tx, tenantId, [{ id: current.financialAccountId, use: "CHANGE" }]);
        await this.postings.reverseOpening(tx, scope, id);
      } else {
        await this.dates.yearForPosting(tx, tenantId, timezone, "date", date);
        asked = await this.postings.reverse(tx, scope, { accountAdjustmentId: id }, date, moneyMoved);
      }
      await tx.accountAdjustment.update({
        where: { id, tenantId },
        data: { status: "REVERSED", reversedAt, reversedById: userId, reversalReason: reason },
        select: { id: true },
      });
      await this.audit.record(tx, {
        action: "account-adjustment.reverse",
        entityType: "account_adjustment",
        entityId: id,
        before: { status: "POSTED" },
        after: { status: "REVERSED", reason, ...(asked && { moneyMoved }) },
      });
      return this.find(tx, tenantId, id);
    });
  }

  /**
   * One opening balance at a time. Not between a document and its reversal, if nobody was asked whether money moved:
   * only one of the two would count, and nobody knows whether that is right.
   */
  private async assertMayOpen(
    tx: TenantClient,
    tenantId: string,
    account: LockedAccount,
    date: BusinessDate,
  ): Promise<void> {
    if (account.opensOn !== null) {
      const message = "The account has an opening balance. Reverse it before you enter another one";
      throw conflict("ACCOUNT_OPENING_BALANCE_EXISTS", "financialAccountId", message);
    }
    const [split] = await tx.$queryRaw<{ number: string; date: Date }[]>`
      SELECT e.document_number AS number, r.entry_date AS date
      FROM account_entries e
      JOIN account_entries r ON r.tenant_id = e.tenant_id AND r.financial_account_id = e.financial_account_id
        AND r.reverses_entry_id = e.id
      WHERE e.tenant_id = ${tenantId}::uuid AND e.financial_account_id = ${account.id}::uuid
        AND e.entry_date < ${date}::date AND r.entry_date >= ${date}::date AND r.money_moved IS NULL
      ORDER BY r.entry_date DESC, r.posting_seq DESC LIMIT 1`;
    if (!split) return;
    const message =
      `${split.number} is from before this date and was reversed on ${fromDate(split.date)}. ` +
      "Enter the balance of a day after that, or of a day before the document";
    throw conflict("OPENING_BALANCE_SPLITS_REVERSAL", "adjustmentDate", message);
  }

  private async find(tx: TenantClient, tenantId: string, id: string): Promise<AccountAdjustment> {
    const row = await tx.accountAdjustment.findFirst({ where: { tenantId, id }, select: ADJUSTMENT });
    if (!row) throw notFound();
    return view(row);
  }
}

const view = (row: Row): AccountAdjustment => ({
  ...row,
  adjustmentDate: fromDate(row.adjustmentDate),
});

const notFound = () =>
  new NotFoundException({ code: "ACCOUNT_ADJUSTMENT_NOT_FOUND", message: "Account adjustment not found" });
