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
}
