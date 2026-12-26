import { Injectable } from "@nestjs/common";
import { type Settleable, settle } from "../../common/settlement.ts";
import type { Decimal } from "../../common/decimal.ts";
import { exact } from "../../common/decimal.ts";
import type { TenantClient } from "../../database/tenant-database.ts";

/** For the `payments` module: what is settled of purchases, and what is used of the credit of their returns. */
@Injectable()
export class PurchaseSettlementService {
  /** Locks these confirmed purchases, in the order of their IDs. Those that the business does not have are left out. */
  async lockDocuments(tx: TenantClient, tenantId: string, ids: string[]): Promise<Settleable[]> {
    return tx.$queryRaw<Settleable[]>`
      SELECT id, supplier_id AS "partyId", purchase_number AS number, purchase_date AS date, outstanding_amount AS available
      FROM purchases WHERE tenant_id = ${tenantId}::uuid AND id = ANY(${ids}::uuid[]) AND status = 'CONFIRMED'
      ORDER BY id FOR UPDATE`;
  }

  /** Locks these confirmed returns in the same way. Available is the credit that is left of each. */
  async lockReturns(tx: TenantClient, tenantId: string, ids: string[]): Promise<Settleable[]> {
    return tx.$queryRaw<Settleable[]>`
      SELECT id, supplier_id AS "partyId", return_number AS number, return_date AS date,
        grand_total - applied_amount - allocated_amount AS available
      FROM purchase_returns WHERE tenant_id = ${tenantId}::uuid AND id = ANY(${ids}::uuid[]) AND status = 'CONFIRMED'
      ORDER BY id FOR UPDATE`;
  }

  /**
   * What is owed for the purchase of each of these returns, by the ID of the return. The purchases stay as they are until
   * the transaction ends.
   */
  async owedForReturned(tx: TenantClient, tenantId: string, returnIds: string[]): Promise<Map<string, Decimal>> {
    const rows = await tx.$queryRaw<{ id: string; owed: Decimal }[]>`
      SELECT r.id, d.outstanding_amount AS owed
      FROM purchase_returns r JOIN purchases d ON d.tenant_id = r.tenant_id AND d.id = r.purchase_id
      WHERE r.tenant_id = ${tenantId}::uuid AND r.id = ANY(${returnIds}::uuid[])
      ORDER BY d.id FOR SHARE OF d`;
    return new Map(rows.map(({ id, owed }) => [id, owed]));
  }

  /**
   * Settles part of a locked purchase, or takes that back with negative amounts.
   *
   * @param paid With payments and opening advances.
   * @param credited With the credit of returns.
   */
  async settle(tx: TenantClient, tenantId: string, id: string, paid: Decimal, credited: Decimal): Promise<void> {
    const where = { id, tenantId };
    const amounts = await tx.purchase.findUniqueOrThrow({
      where,
      select: { grandTotal: true, paidAmount: true, creditedAmount: true },
    });
    await tx.purchase.update({ where, data: settle(amounts, paid, credited), select: { id: true } });
  }

  /** Uses part of the credit of a locked return, or gives it back with a negative amount. */
  async useCredit(tx: TenantClient, tenantId: string, id: string, amount: Decimal): Promise<void> {
    const where = { id, tenantId };
    const { allocatedAmount } = await tx.purchaseReturn.findUniqueOrThrow({ where, select: { allocatedAmount: true } });
    const data = { allocatedAmount: exact(allocatedAmount).plus(amount) };
    await tx.purchaseReturn.update({ where, data, select: { id: true } });
  }
}
