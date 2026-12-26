import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { type BusinessDate, fromDate, toDate, today } from "../../common/business-date.ts";
import { exact } from "../../common/decimal.ts";
import { invalid } from "../../common/errors.ts";
import { type TenantClient, TenantDatabase } from "../../database/tenant-database.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import { AuditService } from "../audit/index.ts";
import { DocumentDatesService, DocumentNumbersService, IdempotencyService } from "../settings/index.ts";
import { TenantsService } from "../tenants/index.ts";
import { AccountPostingsService, notAvailable } from "./account-postings.service.ts";
import type { CreateAccountTransferDto, ListAccountTransfersDto } from "./dto/account-transaction.dto.ts";

const NAME = { select: { id: true, name: true, kind: true } } as const;
const TRANSFER = {
  id: true,
  transferNumber: true,
  transferDate: true,
  fromAccount: NAME,
  toAccount: NAME,
  amount: true,
  referenceNumber: true,
  notes: true,
  status: true,
  reversedAt: true,
  reversedById: true,
  reversalReason: true,
  createdAt: true,
  createdById: true,
} satisfies Prisma.AccountTransferSelect;
type Row = Prisma.AccountTransferGetPayload<{ select: typeof TRANSFER }>;

export type AccountTransfer = Omit<Row, "transferDate"> & { transferDate: BusinessDate };

/**
 * Money that stays in the business, cash deposits and withdrawals included (CB-08). Neither income nor expense: a fee
 * of the bank is an expense of its own.
 */
@Injectable()
export class AccountTransfersService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly tenants: TenantsService,
    private readonly dates: DocumentDatesService,
    private readonly numbers: DocumentNumbersService,
    private readonly idempotency: IdempotencyService,
    private readonly postings: AccountPostingsService,
    private readonly audit: AuditService,
  ) {}

  async list(query: ListAccountTransfersDto): Promise<{ rows: AccountTransfer[]; total: number }> {
    const { financialAccountId: account, status, dateFrom, dateTo, sortOrder, page, pageSize } = query;
    return this.database.run(async (tx, { tenantId }) => {
      const where: Prisma.AccountTransferWhereInput = {
        ...{ tenantId, status },
        transferDate: { gte: dateFrom && toDate(dateFrom), lte: dateTo && toDate(dateTo) },
        ...(account && { OR: [{ fromAccountId: account }, { toAccountId: account }] }),
      };
      const rows = await tx.accountTransfer.findMany({
        where,
        select: TRANSFER,
        orderBy: [{ transferDate: sortOrder }, { id: sortOrder }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      });
      return { rows: rows.map(view), total: await tx.accountTransfer.count({ where }) };
    });
  }

  async get(id: string): Promise<AccountTransfer> {
    return this.database.run((tx, { tenantId }) => this.find(tx, tenantId, id));
  }

  /** Both accounts change together, or neither does. */
  async create(request: CreateAccountTransferDto, key: string): Promise<AccountTransfer> {
    const { transferDate, fromAccountId, toAccountId, referenceNumber = null, notes = null } = request;
    if (fromAccountId === toAccountId) {
      throw invalid("SAME_ACCOUNT", "toAccountId", "Choose two different accounts");
    }
    return this.database.post(async (tx, scope) => {
      const { tenantId, userId } = scope;
      const id = await this.idempotency.once(tx, scope, key, "account-transfer.create", request, async () => {
        const { timezone } = await this.tenants.documentSettings(tx, { lock: true });
        const year = await this.dates.yearForPosting(tx, tenantId, timezone, "transferDate", transferDate);
        const amount = exact(request.amount);
        const values = { transferDate: toDate(transferDate), fromAccountId, toAccountId, amount, referenceNumber };
        const similar = await this.similar(tx, tenantId, values);
        if (similar && request.confirmDuplicate !== true) {
          const message = `${similar} looks the same. Send confirmDuplicate if this is another transfer`;
          throw new ConflictException({ code: "POSSIBLE_DUPLICATE", message });
        }
        const accounts = await this.postings.lock(tx, tenantId, [
          { id: fromAccountId, use: "OUT" },
          { id: toAccountId, use: "IN" },
        ]);
        const [from, to] = [accounts.get(fromAccountId), accounts.get(toAccountId)];
        if (from?.status !== "ACTIVE") throw notAvailable("fromAccountId");
        if (to?.status !== "ACTIVE") throw notAvailable("toAccountId");
        const payout = { date: transferDate, amount };
        const { confirmNegativeBalance } = request;
        const negative = await this.postings.assertCashLeft(tx, tenantId, from, payout, confirmNegativeBalance);

        const transferNumber = await this.numbers.next(tx, tenantId, "ACCOUNT_TRANSFER", year);
        const { id } = await tx.accountTransfer.create({
          data: { ...values, tenantId, transferNumber, financialYearId: year.id, notes, createdById: userId },
          select: { id: true },
        });
        for (const [accountId, direction] of [
          [fromAccountId, "OUT"],
          [toAccountId, "IN"],
        ] as const) {
          await this.postings.post(tx, scope, {
            ...{ accountId, direction, amount, referenceNumber, date: transferDate },
            type: "TRANSFER",
            documentNumber: transferNumber,
            uniqueReference: true,
            source: { accountTransferId: id },
          });
        }
        await this.audit.record(tx, {
          action: "account-transfer.create",
          entityType: "account_transfer",
          entityId: id,
          after: {
            ...{ transferNumber, transferDate, fromAccountId, toAccountId, amount: amount.toFixed() },
            ...{ referenceNumber, notes },
            ...(similar && { confirmedDuplicateOf: similar }),
            ...(negative && { confirmedNegativeBalance: true }),
          },
        });
        return id;
      });
      return this.find(tx, tenantId, id);
    });
  }

  /** Takes the whole transfer back today, for example because it was entered by mistake. */
  async reverse(id: string, reason: string, moneyMoved?: boolean): Promise<AccountTransfer> {
    return this.database.post(async (tx, scope) => {
      const { tenantId, userId } = scope;
      const { timezone } = await this.tenants.documentSettings(tx, { lock: true });
      const [current] = await tx.$queryRaw<{ status: string }[]>`
        SELECT status::text FROM account_transfers
        WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR UPDATE`;
      if (!current) throw notFound();
      if (current.status !== "POSTED") {
        throw new ConflictException({ code: "TRANSFER_NOT_POSTED", message: "The transfer is already reversed" });
      }
      const reversedAt = new Date();
      const date = today(timezone, reversedAt);
      await this.dates.yearForPosting(tx, tenantId, timezone, "date", date);
      const asked = await this.postings.reverse(tx, scope, { accountTransferId: id }, date, moneyMoved);
      await tx.accountTransfer.update({
        where: { id, tenantId },
        data: { status: "REVERSED", reversedAt, reversedById: userId, reversalReason: reason },
        select: { id: true },
      });
      await this.audit.record(tx, {
        action: "account-transfer.reverse",
        entityType: "account_transfer",
        entityId: id,
        before: { status: "POSTED" },
        after: { status: "REVERSED", reason, date, ...(asked && { moneyMoved }) },
      });
      return this.find(tx, tenantId, id);
    });
  }

  /** The number of a document that may be the same one: an equal transfer, or anything with the same reference. */
  private async similar(
    tx: TenantClient,
    tenantId: string,
    values: Pick<
      Prisma.AccountTransferUncheckedCreateInput,
      "transferDate" | "fromAccountId" | "toAccountId" | "amount" | "referenceNumber"
    >,
  ): Promise<string | undefined> {
    const { referenceNumber } = values;
    if (referenceNumber) {
      const found = await this.postings.findReference(tx, tenantId, referenceNumber);
      if (found) return found;
    }
    await this.postings.serialize(tx, `${tenantId}/transfer/${values.fromAccountId}/${values.toAccountId}`);
    const equal = await tx.accountTransfer.findFirst({
      where: { ...(values as Prisma.AccountTransferWhereInput), tenantId, status: "POSTED" },
      select: { transferNumber: true },
      orderBy: { id: "desc" },
    });
    return equal?.transferNumber;
  }

  private async find(tx: TenantClient, tenantId: string, id: string): Promise<AccountTransfer> {
    const row = await tx.accountTransfer.findFirst({ where: { tenantId, id }, select: TRANSFER });
    if (!row) throw notFound();
    return view(row);
  }
}

const view = (row: Row): AccountTransfer => ({ ...row, transferDate: fromDate(row.transferDate) });

const notFound = () =>
  new NotFoundException({ code: "ACCOUNT_TRANSFER_NOT_FOUND", message: "Account transfer not found" });
