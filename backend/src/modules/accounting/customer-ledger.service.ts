import { Injectable } from "@nestjs/common";
import { type BusinessDate, toDate } from "../../common/business-date.ts";
import type { Decimal } from "../../common/decimal.ts";
import type { TenantClient, TenantScope } from "../../database/tenant-database.ts";

export interface CustomerLedgerPosting {
  customerId: string;
  date: BusinessDate;
  /** The document. The database refuses a second entry for the same one. */
  source: { saleId: string } | { salesReturnId: string };
  amount: Decimal;
  description: string;
}

@Injectable()
export class CustomerLedgerService {
  /** A sale raises what the customer owes (debit), a return lowers it (credit). */
  async post(
    tx: TenantClient,
    { tenantId, userId }: TenantScope,
    { customerId, date, source, amount, description }: CustomerLedgerPosting,
  ): Promise<void> {
    if (amount.isZero()) return;
    const sale = "saleId" in source;
    await tx.customerLedgerEntry.create({
      data: {
        tenantId,
        customerId,
        entryDate: toDate(date),
        entryType: sale ? "SALE" : "SALES_RETURN",
        ...(sale ? { debit: amount } : { credit: amount }),
        ...source,
        description,
        createdById: userId,
      },
      select: { id: true },
    });
  }

  /**
   * Takes back the entry of a cancelled sale with an opposite one that names it. A sale of nothing has no
   * entry. The database refuses to reverse an entry twice.
   */
  async reverseSale(
    tx: TenantClient,
    { tenantId, userId }: TenantScope,
    { saleId, date, description }: { saleId: string; date: BusinessDate; description: string },
  ): Promise<void> {
    const entry = await tx.customerLedgerEntry.findFirst({
      where: { tenantId, saleId },
      select: { id: true, customerId: true, debit: true },
    });
    if (!entry) return;
    await tx.customerLedgerEntry.create({
      data: {
        tenantId,
        customerId: entry.customerId,
        entryDate: toDate(date),
        entryType: "REVERSAL",
        credit: entry.debit,
        reversesEntryId: entry.id,
        description,
        createdById: userId,
      },
      select: { id: true },
    });
  }
}
