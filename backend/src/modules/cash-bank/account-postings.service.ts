import { BadRequestException, ConflictException, Injectable } from "@nestjs/common";
import { type BusinessDate, fromDate, toDate } from "../../common/business-date.ts";
import { type Decimal, ZERO, exact } from "../../common/decimal.ts";
import { invalid } from "../../common/errors.ts";
import type { TenantClient, TenantScope } from "../../database/tenant-database.ts";
import { Prisma } from "../../generated/prisma/client.ts";
import type {
  AccountEntryType,
  FinancialAccountKind,
  MoneyDirection,
  RecordStatus,
} from "../../generated/prisma/enums.ts";
import type { LockedPaymentMethod } from "../settings/index.ts";
import { fitsMethod } from "./account-rules.ts";

/** What everyone who records money may see of an account. */
export interface AccountName {
  id: string;
  name: string;
  kind: FinancialAccountKind;
}

/** An account that stays as it is until the transaction ends, with its opening balance. */
export interface LockedAccount extends AccountName {
  status: RecordStatus;
  /** Entries before this date do not count. Null without an opening balance. */
  opensOn: BusinessDate | null;
}

/** The document behind an entry. The database refuses a second entry for the same one. */
type Source =
  { paymentId: string } | { expenseId: string } | { accountTransferId: string } | { accountAdjustmentId: string };

interface Posting {
  accountId: string;
  date: BusinessDate;
  type: Exclude<AccountEntryType, "REVERSAL">;
  direction: MoneyDirection;
  amount: Decimal;
  documentNumber: string;
  referenceNumber?: string | null;
  uniqueReference?: boolean;
  source: Source;
}

/**
 * The only writer of account entries, for this module, `payments` and `expenses`. Each calls it in the transaction of
 * its document, which it has authorized itself. So a user who may record receipts needs no permission for accounts.
 */
@Injectable()
export class AccountPostingsService {
  /**
   * Locks accounts in the order of their IDs. Money in waits for nobody. Payouts from one cash account wait for each
   * other, so that two cannot both spend its last cash.
   */
  async lock(
    tx: TenantClient,
    tenantId: string,
    wanted: { id: string; use: MoneyDirection | "CHANGE" }[],
  ): Promise<Map<string, LockedAccount>> {
    const ids = wanted.map(({ id }) => id);
    // The kind never changes, so it may be read before the lock.
    const kinds = new Map(
      (
        await tx.financialAccount.findMany({ where: { tenantId, id: { in: ids } }, select: { id: true, kind: true } })
      ).map(({ id, kind }) => [id, kind]),
    );
    const locked = new Map<string, LockedAccount>();
    for (const { id, use } of [...wanted].sort((a, b) => (a.id < b.id ? -1 : 1))) {
      const exclusive = use === "CHANGE" || (use === "OUT" && kinds.get(id) === "CASH");
      const [account] = await tx.$queryRaw<Omit<LockedAccount, "opensOn">[]>`
        SELECT id, name, kind::text, status::text FROM financial_accounts
        WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid
        ${exclusive ? Prisma.sql`FOR NO KEY UPDATE` : Prisma.sql`FOR SHARE`}`;
      if (!account) continue;
      const opening = await tx.accountAdjustment.findFirst({
        where: { tenantId, financialAccountId: id, adjustmentType: "OPENING_BALANCE", status: "POSTED" },
        select: { adjustmentDate: true },
      });
      locked.set(id, { ...account, opensOn: opening && fromDate(opening.adjustmentDate) });
    }
    return locked;
  }

  /** The account that the user named, or the default one of the method. Active, of the right kind, and locked. */
  async choose(
    tx: TenantClient,
    tenantId: string,
    method: LockedPaymentMethod,
    requested: string | undefined,
    direction: MoneyDirection,
  ): Promise<LockedAccount> {
    const id =
      requested ??
      (
        await tx.paymentMethodAccount.findFirst({
          where: { tenantId, paymentMethodId: method.id },
          select: { financialAccountId: true },
        })
      )?.financialAccountId;
    const account = id && (await this.lock(tx, tenantId, [{ id, use: direction }])).get(id);
    if (!account || account.status !== "ACTIVE") {
      if (requested !== undefined) throw notAvailable("financialAccountId");
      const message = "This payment method has no active default account. Choose the cash or bank account";
      throw invalid("ACCOUNT_REQUIRED", "financialAccountId", message);
    }
    if (!fitsMethod(method.kind, account.kind)) {
      const message = `${method.name} needs a ${method.kind === "CASH" ? "cash" : "bank"} account`;
      throw invalid("ACCOUNT_KIND_NOT_ALLOWED", "financialAccountId", message);
    }
    return account;
  }

  /** What is in the account, or what would be if it opened on another date. */
  async balance(
    tx: TenantClient,
    tenantId: string,
    { id, opensOn }: Pick<LockedAccount, "id" | "opensOn">,
  ): Promise<Decimal> {
    const { _sum } = await tx.accountEntry.aggregate({
      where: { tenantId, financialAccountId: id, ...(opensOn && { entryDate: { gte: toDate(opensOn) } }) },
      _sum: { moneyIn: true, moneyOut: true },
    });
    return exact(_sum.moneyIn ?? ZERO).minus(_sum.moneyOut ?? ZERO);
  }

  /**
   * A drawer cannot hold less than nothing, so something was not recorded. The user may go on after a warning, which
   * names no amount (CB-21). A bank account may be overdrawn, and a payout that does not count changes nothing.
   *
   * @returns Whether the user confirmed it, for the audit log.
   */
  async assertCashLeft(
    tx: TenantClient,
    tenantId: string,
    account: LockedAccount,
    { date, amount }: { date: BusinessDate; amount: Decimal },
    confirmed: boolean | undefined,
  ): Promise<boolean> {
    if (account.kind !== "CASH" || (account.opensOn !== null && date < account.opensOn)) return false;
    return this.assertNotNegative((await this.balance(tx, tenantId, account)).minus(amount), confirmed);
  }

  assertNotNegative(balance: Decimal, confirmed: boolean | undefined): boolean {
    if (!balance.isNegative() || balance.isZero()) return false;
    if (confirmed === true) return true;
    const message =
      "The cash account would be below zero, so something is not recorded. Send confirmNegativeBalance to go on anyway";
    throw new ConflictException({ code: "NEGATIVE_CASH_BALANCE", message });
  }

  /**
   * The number of a document in effect with the same UPI or bank reference, whatever it is. A second document with it
   * waits until the first one is saved. Call it before locking accounts.
   */
  async findReference(
    tx: TenantClient,
    tenantId: string,
    reference: string,
    exceptExpenses: string[] = [],
  ): Promise<string | undefined> {
    await this.serialize(tx, `${tenantId}/${reference.toLowerCase()}`);
    const [found] = await tx.$queryRaw<{ number: string }[]>`
      SELECT e.document_number AS number FROM account_entries e
      WHERE e.tenant_id = ${tenantId}::uuid AND e.unique_reference AND lower(e.reference_number) = lower(${reference})
        AND (e.expense_id IS NULL OR e.expense_id <> ALL(${exceptExpenses}::uuid[]))
        AND NOT EXISTS (
          SELECT FROM account_entries r WHERE r.tenant_id = e.tenant_id
            AND r.financial_account_id = e.financial_account_id AND r.reverses_entry_id = e.id
        )
      ORDER BY e.posting_seq DESC LIMIT 1`;
    return found?.number;
  }

  /** Lets only one transaction at a time go on with this name, so that the second of two equal ones finds the first. */
  async serialize(tx: TenantClient, name: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${name}, 0))`;
  }

  async post(tx: TenantClient, { tenantId, userId }: TenantScope, posting: Posting): Promise<void> {
    const { accountId, date, type, direction, amount, documentNumber, source } = posting;
    await tx.accountEntry.create({
      data: {
        ...source,
        tenantId,
        financialAccountId: accountId,
        entryDate: toDate(date),
        entryType: type,
        ...(direction === "IN" ? { moneyIn: amount } : { moneyOut: amount }),
        documentNumber,
        referenceNumber: posting.referenceNumber ?? null,
        uniqueReference: posting.uniqueReference === true && posting.referenceNumber != null,
        createdById: userId,
      },
      select: { id: true },
    });
  }

  /**
   * Takes the entries of a document back with opposite ones in the same accounts, even inactive ones. It is always
   * allowed, whatever the balance is then.
   *
   * For an account whose opening balance is later than the document, that balance already contains what the document
   * did. Only the user knows whether money moves again now, as after a bounced cheque, or never did (CB-24).
   *
   * @param moneyMoved Needed then, and refused otherwise.
   * @returns Whether it was needed, for the audit log.
   */
  async reverse(
    tx: TenantClient,
    scope: TenantScope,
    source: Source,
    date: BusinessDate,
    moneyMoved: boolean | undefined,
  ): Promise<boolean> {
    const { tenantId } = scope;
    const entries = await tx.accountEntry.findMany({ where: { tenantId, ...source } });
    const accounts = await this.lock(
      tx,
      tenantId,
      entries.map(({ financialAccountId: id }) => ({ id, use: "IN" as const })),
    );
    const isBefore = ({ financialAccountId, entryDate }: (typeof entries)[number]) => {
      const { opensOn } = accounts.get(financialAccountId)!;
      return opensOn !== null && fromDate(entryDate) < opensOn;
    };
    const asked = entries.some(isBefore);
    if (asked && moneyMoved === undefined) {
      const message =
        "This is from before the opening balance of its account. Send moneyMoved: true if money moves now, false if it never did";
      throw new ConflictException({ code: "MONEY_MOVED_REQUIRED", message });
    }
    if (!asked && moneyMoved !== undefined) {
      const message = "moneyMoved is only for something from before the opening balance of its account";
      throw new BadRequestException({
        code: "MONEY_MOVED_NOT_APPLICABLE",
        message,
        errors: [{ field: "moneyMoved", message }],
      });
    }
    for (const entry of entries) {
      const before = isBefore(entry);
      await this.takeBack(tx, scope, entry, {
        entryDate: before && !moneyMoved ? entry.entryDate : toDate(date),
        moneyMoved: before ? moneyMoved! : null,
      });
    }
    return asked;
  }

  /** On its own date, so that the two always cancel out, whatever opening balance follows. */
  async reverseOpening(tx: TenantClient, scope: TenantScope, accountAdjustmentId: string): Promise<void> {
    const entry = await tx.accountEntry.findFirstOrThrow({ where: { tenantId: scope.tenantId, accountAdjustmentId } });
    await this.takeBack(tx, scope, entry, { entryDate: entry.entryDate, moneyMoved: null });
  }

  private async takeBack(
    tx: TenantClient,
    { tenantId, userId }: TenantScope,
    entry: Prisma.AccountEntryGetPayload<object>,
    values: { entryDate: Date; moneyMoved: boolean | null },
  ): Promise<void> {
    await tx.accountEntry.create({
      data: {
        ...values,
        tenantId,
        financialAccountId: entry.financialAccountId,
        entryType: "REVERSAL",
        moneyIn: entry.moneyOut,
        moneyOut: entry.moneyIn,
        documentNumber: entry.documentNumber,
        referenceNumber: entry.referenceNumber,
        reversesEntryId: entry.id,
        createdById: userId,
      },
      select: { id: true },
    });
  }
}

export const notAvailable = (field: string) =>
  invalid("ACCOUNT_NOT_AVAILABLE", field, "The business has no such active cash or bank account");
