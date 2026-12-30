import { Injectable, NotFoundException } from "@nestjs/common";
import { type BusinessDate, fromDate, toDate } from "../../common/business-date.ts";
import { type Decimal, exact } from "../../common/decimal.ts";
import { type TenantClient, TenantDatabase, type TenantScope } from "../../database/tenant-database.ts";
import { containsText } from "../../database/text-filter.ts";
import type { PaymentType, RecordStatus } from "../../generated/prisma/enums.ts";
import { Prisma } from "../../generated/prisma/client.ts";
import { CustomersService } from "../customers/index.ts";
import type { Party, PartyIdentity, PartyKind } from "../parties/index.ts";
import { SuppliersService } from "../suppliers/index.ts";
import type { LedgerQueryDto, StatementQueryDto } from "./dto/statement-query.dto.ts";
import { mayViewAmounts } from "./supplier-amounts.ts";

/** From the business's own books: what a payment does to the balance of the party. */
const PAYMENT_ENTRIES = {
  CUSTOMER_RECEIPT: { entryType: "RECEIPT", side: "credit" },
  CUSTOMER_REFUND: { entryType: "REFUND", side: "debit" },
  SUPPLIER_PAYMENT: { entryType: "PAYMENT", side: "debit" },
  SUPPLIER_REFUND: { entryType: "REFUND", side: "credit" },
} as const satisfies Record<PaymentType, { entryType: string; side: "debit" | "credit" }>;

type Source = { paymentId: string } | { openingBalanceId: string };

interface Posting {
  party: Party;
  date: BusinessDate;
  amount: Decimal;
  description: string;
}

/** Read as one row per entry. The document of a reversal is that of the entry it takes back. */
interface EntryRow {
  id: string;
  date: Date;
  type: string;
  debit: Decimal;
  credit: Decimal;
  balance: Decimal;
  description: string | null;
  document_type: string;
  document_id: string;
  created_at: Date;
}

interface PartyEntryRow extends EntryRow {
  party_id: string;
  party_code: string;
  party_name: string;
  party_status: RecordStatus;
  document_number: string | null;
}

export interface LedgerEntry {
  id: string;
  date: BusinessDate;
  type: string;
  description: string | null;
  document: { type: string; id: string };
  createdAt: Date;
  /** Like every amount, absent for users who may not see it. */
  debit?: Decimal;
  credit?: Decimal;
  /** After this entry: what a customer owes, or what is owed to a supplier. Negative for an advance. */
  balance?: Decimal;
}

/** An entry in a list of several parties. */
export interface PartyLedgerEntry extends Omit<LedgerEntry, "document"> {
  party: PartyIdentity;
  /** Without a number for an opening balance. */
  document: LedgerEntry["document"] & { number: string | null };
}

export interface Statement {
  party: PartyIdentity;
  dateFrom: BusinessDate | null;
  dateTo: BusinessDate | null;
  /** Before the first date and after the last one, whatever page was asked for. */
  openingBalance?: Decimal;
  totalDebit?: Decimal;
  totalCredit?: Decimal;
  closingBalance?: Decimal;
  entries: LedgerEntry[];
}

/** The names of the tables and columns are constants, so they are safe in raw SQL. */
const LEDGERS = {
  customer: {
    entries: Prisma.raw("customer_ledger_entries"),
    party: Prisma.raw("customer_id"),
    balance: Prisma.raw("debit - credit"),
    /** Of the entry `s`. */
    document: Prisma.raw("s.sale_id"),
    documentType: "SALE",
    return: Prisma.raw("sales_return_id"),
    returnType: "SALES_RETURN",
    parties: Prisma.raw("customers"),
    code: Prisma.raw("customer_code"),
    documents: Prisma.raw("sales"),
    documentNumber: Prisma.raw("invoice_number"),
    returns: Prisma.raw("sales_returns"),
  },
  supplier: {
    entries: Prisma.raw("supplier_ledger_entries"),
    party: Prisma.raw("supplier_id"),
    balance: Prisma.raw("credit - debit"),
    // A correction belongs to the bill that it corrects.
    document: Prisma.raw(`coalesce(s.purchase_id, (
      SELECT k.purchase_id FROM purchase_corrections k WHERE k.tenant_id = s.tenant_id AND k.id = s.purchase_correction_id
    ))`),
    documentType: "PURCHASE",
    return: Prisma.raw("purchase_return_id"),
    returnType: "PURCHASE_RETURN",
    parties: Prisma.raw("suppliers"),
    code: Prisma.raw("supplier_code"),
    documents: Prisma.raw("purchases"),
    documentNumber: Prisma.raw("purchase_number"),
    returns: Prisma.raw("purchase_returns"),
  },
};

/** The number of the document behind an entry, in the query of {@link PartyLedgerService.entries}. */
const NUMBER = ({ documentNumber }: { documentNumber: Prisma.Sql }) =>
  Prisma.sql`coalesce(d.${documentNumber}, r.return_number, p.payment_number)`;

/** Entries of payments and opening balances in the ledgers of both kinds, and statements. */
@Injectable()
export class PartyLedgerService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly customers: CustomersService,
    private readonly suppliers: SuppliersService,
  ) {}

  /** The customer or supplier of the business, active or not. */
  async identify(
    tx: TenantClient,
    tenantId: string,
    { kind, id }: Party,
    options: { lock: boolean },
  ): Promise<PartyIdentity | undefined> {
    const parties = kind === "customer" ? this.customers : this.suppliers;
    return parties.identify(tx, tenantId, id, options);
  }

  async postPayment(
    tx: TenantClient,
    scope: TenantScope,
    { paymentId, paymentType, ...posting }: Posting & { paymentId: string; paymentType: PaymentType },
  ): Promise<void> {
    const { entryType, side } = PAYMENT_ENTRIES[paymentType];
    await this.insert(tx, scope, posting, { entryType, [side]: posting.amount, paymentId });
  }

  async postOpeningBalance(
    tx: TenantClient,
    scope: TenantScope,
    { openingBalanceId, side, ...posting }: Posting & { openingBalanceId: string; side: "DEBIT" | "CREDIT" },
  ): Promise<void> {
    const amount = side === "DEBIT" ? { debit: posting.amount } : { credit: posting.amount };
    await this.insert(tx, scope, posting, { entryType: "OPENING_BALANCE", ...amount, openingBalanceId });
  }

  /** Takes an entry back with an opposite one that names it. The database refuses to do that twice. */
  async reverse(
    tx: TenantClient,
    scope: TenantScope,
    { party, source, date, description }: Omit<Posting, "amount"> & { source: Source },
  ): Promise<void> {
    const query = { where: { tenantId: scope.tenantId, ...source }, select: { id: true, debit: true, credit: true } };
    const { id, debit, credit } =
      party.kind === "customer"
        ? await tx.customerLedgerEntry.findFirstOrThrow(query)
        : await tx.supplierLedgerEntry.findFirstOrThrow(query);
    const values = { entryType: "REVERSAL", debit: credit, credit: debit, reversesEntryId: id } as const;
    await this.insert(tx, scope, { party, date, description }, values);
  }

  /** What happened between two dates, oldest first, with the balance after each entry. */
  async statement(party: Party, query: StatementQueryDto): Promise<{ statement: Statement; total: number }> {
    const { dateFrom, dateTo, page, pageSize } = query;
    return this.database.run(async (tx, { tenantId }) => {
      const identity = await this.identify(tx, tenantId, party, { lock: false });
      if (!identity) throw partyNotFound(party.kind);
      const { entries, party: column, balance, document, documentType, ...returns } = LEDGERS[party.kind];
      const mine = Prisma.sql`tenant_id = ${tenantId}::uuid AND ${column} = ${party.id}::uuid`;
      const from = dateFrom ?? "0001-01-01";
      const to = dateTo ?? "9999-12-31";
      const [totals] = await tx.$queryRaw<
        { opening: Decimal; debit: Decimal; credit: Decimal; closing: Decimal; total: number }[]
      >`
        SELECT coalesce(sum(${balance}) FILTER (WHERE entry_date < ${from}::date), 0) AS opening,
          coalesce(sum(debit) FILTER (WHERE entry_date >= ${from}::date), 0) AS debit,
          coalesce(sum(credit) FILTER (WHERE entry_date >= ${from}::date), 0) AS credit,
          coalesce(sum(${balance}), 0) AS closing,
          (count(*) FILTER (WHERE entry_date >= ${from}::date))::int AS total
        FROM ${entries} WHERE ${mine} AND entry_date <= ${to}::date`;
      const rows = await tx.$queryRaw<EntryRow[]>`
        SELECT e.id, e.entry_date AS date, e.entry_type::text AS type, e.debit, e.credit, e.balance, e.description,
          e.created_at,
          CASE WHEN ${document} IS NOT NULL THEN ${documentType}
            WHEN s.${returns.return} IS NOT NULL THEN ${returns.returnType}
            WHEN s.payment_id IS NOT NULL THEN 'PAYMENT' ELSE 'OPENING_BALANCE' END AS document_type,
          coalesce(${document}, s.${returns.return}, s.payment_id, s.opening_balance_id) AS document_id
        FROM (
          SELECT *, sum(${balance}) OVER (ORDER BY entry_date, posting_seq) AS balance FROM ${entries} WHERE ${mine}
        ) e
        JOIN ${entries} s ON s.tenant_id = e.tenant_id AND s.${column} = e.${column}
          AND s.id = coalesce(e.reverses_entry_id, e.id)
        WHERE e.entry_date BETWEEN ${from}::date AND ${to}::date
        ORDER BY e.entry_date, e.posting_seq LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;

      const visible = mayViewAmounts(party.kind);
      const { opening, debit, credit, closing, total } = totals!;
      return {
        statement: {
          party: identity,
          dateFrom: dateFrom ?? null,
          dateTo: dateTo ?? null,
          ...(visible && { openingBalance: opening, totalDebit: debit, totalCredit: credit, closingBalance: closing }),
          entries: rows.map((row) => ({
            id: row.id,
            date: fromDate(row.date),
            type: row.type,
            description: row.description,
            document: { type: row.document_type, id: row.document_id },
            createdAt: row.created_at,
            ...(visible && { debit: row.debit, credit: row.credit, balance: exact(row.balance) }),
          })),
        },
        total,
      };
    });
  }

  /**
   * Entries of all customers or suppliers, or of one. Each has the balance of its party after it, over all entries up
   * to it, so that it is the same whatever is filtered.
   */
  async entries(kind: PartyKind, query: LedgerQueryDto): Promise<{ rows: PartyLedgerEntry[]; total: number }> {
    const { partyId, type, search, dateFrom, dateTo, sortOrder, page, pageSize } = query;
    return this.database.run(async (tx, { tenantId }) => {
      if (partyId && !(await this.identify(tx, tenantId, { kind, id: partyId }, { lock: false }))) {
        throw partyNotFound(kind);
      }
      const ledger = LEDGERS[kind];
      const text = search && `%${containsText(search).contains}%`;
      const filters = [
        Prisma.sql`e.tenant_id = ${tenantId}::uuid`,
        ...(partyId ? [Prisma.sql`e.${ledger.party} = ${partyId}::uuid`] : []),
        ...(type ? [Prisma.sql`e.entry_type::text = ${type}`] : []),
        ...(dateFrom ? [Prisma.sql`e.entry_date >= ${dateFrom}::date`] : []),
        ...(dateTo ? [Prisma.sql`e.entry_date <= ${dateTo}::date`] : []),
        ...(text ? [Prisma.sql`(${NUMBER(ledger)} ILIKE ${text} OR e.description ILIKE ${text})`] : []),
      ];
      // The document of a reversal is that of the entry it takes back.
      const from = Prisma.sql`
        FROM ${ledger.entries} e
        JOIN ${ledger.entries} s ON s.tenant_id = e.tenant_id AND s.${ledger.party} = e.${ledger.party}
          AND s.id = coalesce(e.reverses_entry_id, e.id)
        LEFT JOIN ${ledger.documents} d ON d.tenant_id = s.tenant_id AND d.id = ${ledger.document}
        LEFT JOIN ${ledger.returns} r ON r.tenant_id = s.tenant_id AND r.id = s.${ledger.return}
        LEFT JOIN payments p ON p.tenant_id = s.tenant_id AND p.id = s.payment_id
        WHERE ${Prisma.join(filters, " AND ")}`;
      const order = sortOrder === "desc" ? Prisma.sql`DESC` : Prisma.sql`ASC`;
      // The balance is added up only for the entries of the page.
      const rows = await tx.$queryRaw<PartyEntryRow[]>`
        SELECT l.*, c.${ledger.code} AS party_code, c.name AS party_name, c.status::text AS party_status,
          (SELECT sum(${ledger.balance}) FROM ${ledger.entries} b
            WHERE b.tenant_id = ${tenantId}::uuid AND b.${ledger.party} = l.party_id
              AND (b.entry_date, b.posting_seq) <= (l.date, l.posting_seq)) AS balance
        FROM (
          SELECT e.id, e.entry_date AS date, e.posting_seq, e.entry_type::text AS type, e.debit, e.credit, e.description,
            e.created_at, e.${ledger.party} AS party_id, ${NUMBER(ledger)} AS document_number,
            CASE WHEN ${ledger.document} IS NOT NULL THEN ${ledger.documentType}
              WHEN s.${ledger.return} IS NOT NULL THEN ${ledger.returnType}
              WHEN s.payment_id IS NOT NULL THEN 'PAYMENT' ELSE 'OPENING_BALANCE' END AS document_type,
            coalesce(${ledger.document}, s.${ledger.return}, s.payment_id, s.opening_balance_id) AS document_id
          ${from}
          ORDER BY e.entry_date ${order}, e.posting_seq ${order} LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}
        ) l
        JOIN ${ledger.parties} c ON c.tenant_id = ${tenantId}::uuid AND c.id = l.party_id
        ORDER BY l.date ${order}, l.posting_seq ${order}`;
      const [count] = await tx.$queryRaw<{ total: number }[]>`SELECT count(*)::int AS total ${from}`;

      const visible = mayViewAmounts(kind);
      return {
        rows: rows.map((row) => ({
          id: row.id,
          date: fromDate(row.date),
          type: row.type,
          description: row.description,
          party: { id: row.party_id, code: row.party_code, name: row.party_name, status: row.party_status },
          document: { type: row.document_type, id: row.document_id, number: row.document_number },
          createdAt: row.created_at,
          ...(visible && { debit: row.debit, credit: row.credit, balance: exact(row.balance) }),
        })),
        total: count?.total ?? 0,
      };
    });
  }

  private async insert(
    tx: TenantClient,
    { tenantId, userId }: TenantScope,
    { party, date, description }: Pick<Posting, "party" | "date" | "description">,
    values: {
      entryType: "OPENING_BALANCE" | "RECEIPT" | "PAYMENT" | "REFUND" | "REVERSAL";
      debit?: Decimal;
      credit?: Decimal;
      paymentId?: string;
      openingBalanceId?: string;
      reversesEntryId?: string;
    },
  ): Promise<void> {
    const common = { ...values, tenantId, entryDate: toDate(date), description, createdById: userId };
    const select = { id: true };
    if (party.kind === "customer") {
      const data = { ...common, customerId: party.id } as Prisma.CustomerLedgerEntryUncheckedCreateInput;
      await tx.customerLedgerEntry.create({ data, select });
    } else {
      const data = { ...common, supplierId: party.id } as Prisma.SupplierLedgerEntryUncheckedCreateInput;
      await tx.supplierLedgerEntry.create({ data, select });
    }
  }
}

/** The same codes as those of the parties' own endpoints. */
export const partyNotFound = (kind: PartyKind) =>
  kind === "customer"
    ? new NotFoundException({ code: "CUSTOMER_NOT_FOUND", message: "Debtor not found" })
    : new NotFoundException({ code: "SUPPLIER_NOT_FOUND", message: "Creditor not found" });
