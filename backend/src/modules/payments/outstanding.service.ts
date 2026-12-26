import { Injectable } from "@nestjs/common";
import { type BusinessDate, fromDate, today } from "../../common/business-date.ts";
import { type Decimal, ZERO, sum } from "../../common/decimal.ts";
import type { PageQueryDto } from "../../common/dto/page-query.dto.ts";
import { TenantDatabase } from "../../database/tenant-database.ts";
import { Prisma } from "../../generated/prisma/client.ts";
import { PartyLedgerService, openingSide, partyNotFound } from "../accounting/index.ts";
import type { Party, PartyIdentity, PartyKind } from "../parties/index.ts";
import { TenantsService } from "../tenants/index.ts";
import type { SourceType, TargetType } from "./allocation.ts";
import type { ListOutstandingDto } from "./dto/payment.dto.ts";
import { PAYMENT_TYPES } from "./payment-rules.ts";

interface Amounts {
  /** From the ledger: what the customer owes, or what is owed to the supplier. Negative for an advance. */
  balance: Decimal;
  /** Of all unpaid documents, and of refunds that are owed again. */
  dueAmount: Decimal;
  /** Advances and credits that are not used yet. The balance is what is due without them. */
  creditAmount: Decimal;
}

export type OutstandingParty = PartyIdentity & Amounts & { oldestDueDate: BusinessDate | null };

interface Open<T> {
  type: T;
  id: string;
  /** Null for an opening balance. */
  number: string | null;
  date: BusinessDate;
  totalAmount: Decimal;
}

export interface PartyOutstanding extends Amounts {
  party: PartyIdentity;
  /** Oldest first, one page of them. */
  documents: (Open<TargetType> & { outstandingAmount: Decimal; ageDays: number })[];
  /** Oldest first, all of them. */
  credits: (Open<SourceType> & { availableAmount: Decimal })[];
}

interface OpenRow {
  type: string;
  id: string;
  number: string | null;
  date: Date;
  total: Decimal;
  open: Decimal;
}

/** The names are constants, so they are safe in raw SQL. */
const TABLES = {
  customer: {
    parties: Prisma.raw("customers"),
    code: Prisma.raw("customer_code"),
    party: Prisma.raw("customer_id"),
    entries: Prisma.raw("customer_ledger_entries"),
    balance: Prisma.raw("debit - credit"),
    documents: Prisma.raw("sales"),
    documentType: "SALE",
    documentNumber: Prisma.raw("invoice_number"),
    documentDate: Prisma.raw("invoice_date"),
    returns: Prisma.raw("sales_returns"),
    returnType: "SALES_RETURN",
  },
  supplier: {
    parties: Prisma.raw("suppliers"),
    code: Prisma.raw("supplier_code"),
    party: Prisma.raw("supplier_id"),
    entries: Prisma.raw("supplier_ledger_entries"),
    balance: Prisma.raw("credit - debit"),
    documents: Prisma.raw("purchases"),
    documentType: "PURCHASE",
    documentNumber: Prisma.raw("purchase_number"),
    documentDate: Prisma.raw("purchase_date"),
    returns: Prisma.raw("purchase_returns"),
    returnType: "PURCHASE_RETURN",
  },
};

/**
 * What is still to be paid. One query needs documents, returns, payments and opening balances together, so
 * this reads tables of other modules, but never writes them (AD-63).
 */
@Injectable()
export class OutstandingService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly tenants: TenantsService,
    private readonly ledger: PartyLedgerService,
  ) {}

  /** Customers or suppliers with something unpaid or an unused credit, those that owe or are owed most first. */
  async list(kind: PartyKind, query: ListOutstandingDto): Promise<{ rows: OutstandingParty[]; total: number }> {
    const { search, page, pageSize } = query;
    const { parties, code, party, entries, balance } = TABLES[kind];
    return this.database.run(async (tx, { tenantId }) => {
      const pattern = `%${(search ?? "").replace(/[\\%_]/g, "\\$&")}%`;
      const from = Prisma.sql`
        FROM (
          SELECT party_id, sum(open) FILTER (WHERE is_due) AS due, sum(open) FILTER (WHERE NOT is_due) AS credit,
            min(date) FILTER (WHERE is_due) AS oldest
          FROM (
            SELECT true AS is_due, d.* FROM (${dueRows(kind, tenantId)}) d
            UNION ALL SELECT false, c.* FROM (${creditRows(kind, tenantId)}) c
          ) records GROUP BY party_id
        ) o
        JOIN ${parties} p ON p.tenant_id = ${tenantId}::uuid AND p.id = o.party_id
        WHERE p.name ILIKE ${pattern} OR p.${code} ILIKE ${pattern}`;
      const [count] = await tx.$queryRaw<{ total: number }[]>`SELECT count(*)::int AS total ${from}`;
      const rows = await tx.$queryRaw<
        (PartyIdentity & { balance: Decimal; due: Decimal | null; credit: Decimal | null; oldest: Date | null })[]
      >`
        SELECT p.id, p.${code} AS code, p.name, p.status::text, o.due, o.credit, o.oldest, (
          SELECT coalesce(sum(${balance}), 0) FROM ${entries} WHERE tenant_id = p.tenant_id AND ${party} = p.id
        ) AS balance
        ${from} ORDER BY balance DESC, p.name, p.id LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;
      return {
        rows: rows.map(({ due, credit, oldest, ...row }) => ({
          ...row,
          dueAmount: due ?? ZERO,
          creditAmount: credit ?? ZERO,
          oldestDueDate: oldest && fromDate(oldest),
        })),
        total: count!.total,
      };
    });
  }

  /** What one customer or supplier has open: what a user chooses from to allocate a payment. */
  async get(party: Party, query: PageQueryDto): Promise<{ outstanding: PartyOutstanding; total: number }> {
    const { kind, id } = party;
    const { page, pageSize } = query;
    const { entries, party: column, balance } = TABLES[kind];
    return this.database.run(async (tx, { tenantId }) => {
      const identity = await this.ledger.identify(tx, tenantId, party, { lock: false });
      if (!identity) throw partyNotFound(kind);
      const { timezone } = await this.tenants.documentSettings(tx, { lock: false });
      const [summary] = await tx.$queryRaw<{ balance: Decimal; due: Decimal; total: number }[]>`
        SELECT count(*)::int AS total, coalesce(sum(open), 0) AS due, (
          SELECT coalesce(sum(${balance}), 0) FROM ${entries}
          WHERE tenant_id = ${tenantId}::uuid AND ${column} = ${id}::uuid
        ) AS balance
        FROM (${dueRows(kind, tenantId, id)}) d`;
      const documents = await tx.$queryRaw<OpenRow[]>`
        SELECT * FROM (${dueRows(kind, tenantId, id)}) d
        ORDER BY date, id LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;
      const credits = await tx.$queryRaw<OpenRow[]>`
        SELECT * FROM (${creditRows(kind, tenantId, id)}) c ORDER BY date, id`;
      const now = today(timezone);
      return {
        outstanding: {
          party: identity,
          balance: summary!.balance,
          dueAmount: summary!.due,
          creditAmount: sum(credits.map(({ open }) => open)),
          documents: documents.map((row) => ({
            ...named<TargetType>(row),
            outstandingAmount: row.open,
            ageDays: daysBetween(fromDate(row.date), now),
          })),
          credits: credits.map((row) => ({ ...named<SourceType>(row), availableAmount: row.open })),
        },
        total: summary!.total,
      };
    });
  }
}

const named = <T extends string>({ type, id, number, date, total }: OpenRow): Open<T> => ({
  type: type as T,
  id,
  number,
  date: fromDate(date),
  totalAmount: total,
});

const daysBetween = (from: BusinessDate, to: BusinessDate): number => (Date.parse(to) - Date.parse(from)) / 86_400_000;

const only = (column: Prisma.Sql, partyId?: string) =>
  partyId === undefined ? Prisma.empty : Prisma.sql`AND ${column} = ${partyId}::uuid`;

/**
 * Unpaid documents and opening amounts, and refunds of payments that were reversed since (AD-67), of one party or of
 * all.
 */
function dueRows(kind: PartyKind, tenantId: string, partyId?: string): Prisma.Sql {
  const { party, documents, documentType, documentNumber, documentDate } = TABLES[kind];
  return Prisma.sql`
    SELECT ${party} AS party_id, ${documentType}::text AS type, id, ${documentNumber}::text AS number,
      ${documentDate} AS date, grand_total AS total, outstanding_amount AS open
    FROM ${documents}
    WHERE tenant_id = ${tenantId}::uuid AND status = 'CONFIRMED' AND outstanding_amount > 0 ${only(party, partyId)}
    UNION ALL
    SELECT ${party}, 'PAYMENT', id, payment_number::text, payment_date, amount, amount - allocated_amount
    FROM payments
    WHERE tenant_id = ${tenantId}::uuid AND status = 'POSTED' AND amount > allocated_amount
      AND payment_type = ${PAYMENT_TYPES[kind].refund}::"PaymentType" ${only(party, partyId)}
    UNION ALL ${openingRows(kind, "DUE", tenantId, partyId)}`;
}

/** Unused advances, credits of returns and opening advances. */
function creditRows(kind: PartyKind, tenantId: string, partyId?: string): Prisma.Sql {
  const { party, returns, returnType } = TABLES[kind];
  return Prisma.sql`
    SELECT ${party} AS party_id, 'PAYMENT' AS type, id, payment_number::text AS number, payment_date AS date,
      amount AS total, amount - allocated_amount AS open
    FROM payments
    WHERE tenant_id = ${tenantId}::uuid AND status = 'POSTED' AND amount > allocated_amount
      AND payment_type = ${PAYMENT_TYPES[kind].payment}::"PaymentType" ${only(party, partyId)}
    UNION ALL
    SELECT ${party}, ${returnType}::text, id, return_number::text, return_date, grand_total,
      grand_total - applied_amount - allocated_amount
    FROM ${returns}
    WHERE tenant_id = ${tenantId}::uuid AND status = 'CONFIRMED'
      AND grand_total > applied_amount + allocated_amount ${only(party, partyId)}
    UNION ALL ${openingRows(kind, "ADVANCE", tenantId, partyId)}`;
}

function openingRows(kind: PartyKind, balance: "DUE" | "ADVANCE", tenantId: string, partyId?: string): Prisma.Sql {
  const { party } = TABLES[kind];
  return Prisma.sql`
    SELECT ${party}, 'OPENING_BALANCE', id, NULL, balance_date, amount, amount - allocated_amount
    FROM opening_balances
    WHERE tenant_id = ${tenantId}::uuid AND ${party} IS NOT NULL AND status = 'POSTED' AND amount > allocated_amount
      AND side = ${openingSide(kind, balance)}::"BalanceSide" ${only(party, partyId)}`;
}
