import { Injectable } from "@nestjs/common";
import { type BusinessDate, toDate } from "../../common/business-date.ts";
import type { Decimal } from "../../common/decimal.ts";
import type { TenantClient, TenantScope } from "../../database/tenant-database.ts";

export interface SupplierLedgerPosting {
  supplierId: string;
  date: BusinessDate;
  /** The document. The database refuses a second entry for the same one. */
  source: { purchaseId: string } | { purchaseReturnId: string };
  amount: Decimal;
  description: string;
}

@Injectable()
export class SupplierLedgerService {
  /** A purchase raises what the business owes the supplier (credit), a return lowers it (debit). */
  async post(
    tx: TenantClient,
    { tenantId, userId }: TenantScope,
    { supplierId, date, source, amount, description }: SupplierLedgerPosting,
  ): Promise<void> {
    if (amount.isZero()) return;
    const side = "purchaseId" in source ? { credit: amount } : { debit: amount };
    await tx.supplierLedgerEntry.create({
      data: {
        tenantId,
        supplierId,
        entryDate: toDate(date),
        entryType: "purchaseId" in source ? "PURCHASE" : "PURCHASE_RETURN",
        ...side,
        ...source,
        description,
        createdById: userId,
      },
      select: { id: true },
    });
  }

  /**
   * Takes back the entry of a cancelled purchase with an opposite one that names it. A purchase of nothing has no
   * entry. The database refuses to reverse an entry twice.
   */
  async reversePurchase(
    tx: TenantClient,
    { tenantId, userId }: TenantScope,
    { purchaseId, date, description }: { purchaseId: string; date: BusinessDate; description: string },
  ): Promise<void> {
    const entry = await tx.supplierLedgerEntry.findFirst({
      where: { tenantId, purchaseId },
      select: { id: true, supplierId: true, credit: true },
    });
    if (!entry) return;
    await tx.supplierLedgerEntry.create({
      data: {
        tenantId,
        supplierId: entry.supplierId,
        entryDate: toDate(date),
        entryType: "REVERSAL",
        debit: entry.credit,
        reversesEntryId: entry.id,
        description,
        createdById: userId,
      },
      select: { id: true },
    });
  }
}
