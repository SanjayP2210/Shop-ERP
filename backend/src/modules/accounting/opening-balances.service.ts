import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { type BusinessDate, fromDate, toDate, today } from "../../common/business-date.ts";
import { type Decimal, exact } from "../../common/decimal.ts";
import { conflict, invalid } from "../../common/errors.ts";
import type { Settleable } from "../../common/settlement.ts";
import { type TenantClient, TenantDatabase } from "../../database/tenant-database.ts";
import { violatedIndex } from "../../database/unique-violation.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import type { BalanceSide } from "../../generated/prisma/enums.ts";
import { AuditService } from "../audit/index.ts";
import type { PartyKind } from "../parties/index.ts";
import { DocumentDatesService } from "../settings/index.ts";
import { TenantsService } from "../tenants/index.ts";
import type { CreateOpeningBalanceDto, ListOpeningBalancesDto, OpeningBalanceKind } from "./dto/opening-balance.dto.ts";
import { PartyLedgerService } from "./party-ledger.service.ts";
import { assertMayViewAmounts, mayViewAmounts } from "./supplier-amounts.ts";

const ROW = {
  id: true,
  customer: { select: { id: true, customerCode: true, name: true } },
  supplier: { select: { id: true, supplierCode: true, name: true } },
  balanceDate: true,
  side: true,
  amount: true,
  allocatedAmount: true,
  notes: true,
  status: true,
  reversedAt: true,
  reversedById: true,
  reversalReason: true,
  createdAt: true,
  createdById: true,
} satisfies Prisma.OpeningBalanceSelect;
type Row = Prisma.OpeningBalanceGetPayload<{ select: typeof ROW }>;

export type OpeningBalance = Omit<
  Row,
  "customer" | "supplier" | "side" | "balanceDate" | "amount" | "allocatedAmount"
> & {
  party: { kind: PartyKind; id: string; code: string; name: string };
  kind: OpeningBalanceKind;
  balanceDate: BusinessDate;
  /** Absent for users who may not see it. */
  amount?: Decimal;
  allocatedAmount?: Decimal;
  /** Still to be paid, or not yet used. */
  remainingAmount?: Decimal;
};

/** A customer owes a debit, and a supplier is owed a credit. */
export const openingSide = (party: PartyKind, kind: OpeningBalanceKind): BalanceSide =>
  (party === "customer") === (kind === "DUE") ? "DEBIT" : "CREDIT";

/** What a customer owed, or a supplier was owed, before the first document. One for each of them. */
@Injectable()
export class OpeningBalancesService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly tenants: TenantsService,
    private readonly dates: DocumentDatesService,
    private readonly ledger: PartyLedgerService,
    private readonly audit: AuditService,
  ) {}

  async list(query: ListOpeningBalancesDto): Promise<{ rows: OpeningBalance[]; total: number }> {
    const { partyKind, partyId, status, page, pageSize } = query;
    return this.database.run(async (tx, { tenantId }) => {
      const where: Prisma.OpeningBalanceWhereInput = {
        tenantId,
        status,
        ...(partyKind === "customer" && { customerId: { not: null } }),
        ...(partyKind === "supplier" && { supplierId: { not: null } }),
        ...(partyId && { OR: [{ customerId: partyId }, { supplierId: partyId }] }),
      };
      const rows = await tx.openingBalance.findMany({
        where,
        select: ROW,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      });
      return { rows: rows.map(view), total: await tx.openingBalance.count({ where }) };
    });
  }

  async get(id: string): Promise<OpeningBalance> {
    return this.database.run((tx, { tenantId }) => this.find(tx, tenantId, id));
  }

  /** Posts at once. The database refuses a second one for the same party, also at the same moment. */
  async create(request: CreateOpeningBalanceDto): Promise<OpeningBalance> {
    const { partyKind, partyId, kind, amount, balanceDate, notes = null } = request;
    assertMayViewAmounts(partyKind);
    return this.database.post(async (tx, scope) => {
      const { tenantId, userId } = scope;
      const { timezone } = await this.tenants.documentSettings(tx, { lock: true });
      await this.dates.yearForPosting(tx, tenantId, timezone, "balanceDate", balanceDate);
      const party = { kind: partyKind, id: partyId };
      if (!(await this.ledger.identify(tx, tenantId, party, { lock: true }))) {
        throw invalid("PARTY_NOT_AVAILABLE", "partyId", `The business has no such ${partyKind}`);
      }
      const side = openingSide(partyKind, kind);
      const { id } = await refuseSecond(
        tx.openingBalance.create({
          data: {
            tenantId,
            ...(partyKind === "customer" ? { customerId: partyId } : { supplierId: partyId }),
            balanceDate: toDate(balanceDate),
            side,
            amount: exact(amount),
            notes,
            createdById: userId,
          },
          select: { id: true },
        }),
      );
      const posting = { party, date: balanceDate, amount: exact(amount), description: "Opening balance" };
      await this.ledger.postOpeningBalance(tx, scope, { ...posting, openingBalanceId: id, side });
      await this.audit.record(tx, {
        action: "opening-balance.create",
        entityType: "opening_balance",
        entityId: id,
        after: { partyKind, partyId, kind, amount: exact(amount).toFixed(), balanceDate, notes },
      });
      return this.find(tx, tenantId, id);
    });
  }

  /** Takes it back today. What is allocated to or from it must be released first. */
  async reverse(id: string, reason: string): Promise<OpeningBalance> {
    return this.database.post(async (tx, scope) => {
      const { tenantId, userId } = scope;
      const { timezone } = await this.tenants.documentSettings(tx, { lock: true });
      await tx.$queryRaw`
        SELECT 1 FROM opening_balances WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR UPDATE`;
      const current = await tx.openingBalance.findFirst({ where: { tenantId, id }, select: ROW });
      if (!current) throw notFound();
      const { party } = view(current);
      assertMayViewAmounts(party.kind);
      if (current.status !== "POSTED") {
        const message = "The opening balance is already reversed";
        throw new ConflictException({ code: "OPENING_BALANCE_NOT_POSTED", message });
      }
      if (!current.allocatedAmount.isZero()) {
        const message =
          "Payments are allocated to the opening balance, or it to invoices or a refund. Release them, or reverse the refund, first";
        throw new ConflictException({ code: "OPENING_BALANCE_ALLOCATED", message });
      }
      const date = today(timezone);
      await this.dates.yearForPosting(tx, tenantId, timezone, "date", date);
      const description = "Reversed opening balance";
      await this.ledger.reverse(tx, scope, { party, source: { openingBalanceId: id }, date, description });
      await tx.openingBalance.update({
        where: { id, tenantId },
        data: { status: "REVERSED", reversedAt: new Date(), reversedById: userId, reversalReason: reason },
        select: { id: true },
      });
      await this.audit.record(tx, {
        action: "opening-balance.reverse",
        entityType: "opening_balance",
        entityId: id,
        before: { status: "POSTED" },
        after: { status: "REVERSED", reason },
      });
      return this.find(tx, tenantId, id);
    });
  }

  /** For `payments`: locks these in the order of their IDs, if they are in effect and of this kind. */
  async lock(
    tx: TenantClient,
    tenantId: string,
    party: PartyKind,
    kind: OpeningBalanceKind,
    ids: string[],
  ): Promise<Settleable[]> {
    return tx.$queryRaw<Settleable[]>`
      SELECT id, coalesce(customer_id, supplier_id) AS "partyId", NULL::text AS number, balance_date AS date,
        amount - allocated_amount AS available
      FROM opening_balances
      WHERE tenant_id = ${tenantId}::uuid AND id = ANY(${ids}::uuid[]) AND status = 'POSTED'
        AND side = ${openingSide(party, kind)}::"BalanceSide"
        AND CASE WHEN ${party === "customer"} THEN customer_id ELSE supplier_id END IS NOT NULL
      ORDER BY id FOR UPDATE`;
  }

  /** Settles or uses part of a locked one, or takes that back with a negative amount. */
  async allocate(tx: TenantClient, tenantId: string, id: string, amount: Decimal): Promise<void> {
    const where = { id, tenantId };
    const { allocatedAmount } = await tx.openingBalance.findUniqueOrThrow({ where, select: { allocatedAmount: true } });
    const data = { allocatedAmount: exact(allocatedAmount).plus(amount) };
    await tx.openingBalance.update({ where, data, select: { id: true } });
  }

  private async find(tx: TenantClient, tenantId: string, id: string): Promise<OpeningBalance> {
    const row = await tx.openingBalance.findFirst({ where: { tenantId, id }, select: ROW });
    if (!row) throw notFound();
    return view(row);
  }
}

function view({ customer, supplier, side, balanceDate, amount, allocatedAmount, ...row }: Row): OpeningBalance {
  const party = customer
    ? { kind: "customer" as const, id: customer.id, code: customer.customerCode, name: customer.name }
    : { kind: "supplier" as const, id: supplier!.id, code: supplier!.supplierCode, name: supplier!.name };
  const remainingAmount = row.status === "POSTED" ? exact(amount).minus(allocatedAmount) : exact(0);
  return {
    ...row,
    party,
    kind: side === openingSide(party.kind, "DUE") ? "DUE" : "ADVANCE",
    balanceDate: fromDate(balanceDate),
    ...(mayViewAmounts(party.kind) && { amount, allocatedAmount, remainingAmount }),
  };
}

async function refuseSecond<T>(write: Promise<T>): Promise<T> {
  try {
    return await write;
  } catch (error) {
    if (!violatedIndex(error)?.endsWith("_posted_key")) throw error;
    const message = "There already is an opening balance. Reverse it before you enter another one";
    throw conflict("OPENING_BALANCE_EXISTS", "partyId", message);
  }
}

const notFound = () =>
  new NotFoundException({ code: "OPENING_BALANCE_NOT_FOUND", message: "Opening balance not found" });
