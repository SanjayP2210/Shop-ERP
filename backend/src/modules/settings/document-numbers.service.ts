import { randomUUID } from "node:crypto";
import { Injectable } from "@nestjs/common";
import type { TenantClient } from "../../database/tenant-database.ts";
import type { DocumentType } from "../../generated/prisma/enums.ts";
import { type FinancialYear, yearsOf } from "./financial-year.ts";

/** Three letters at most, so that a number stays within the 16 characters of a GST invoice number. */
const SERIES = {
  PURCHASE: "PUR",
  PURCHASE_RETURN: "PRT",
  STOCK_ADJUSTMENT: "ADJ",
  SALE: "INV",
  /** The number of a sales return is that of its credit note. */
  SALES_RETURN: "CRN",
  DISPATCH: "DSP",
  CUSTOMER_RECEIPT: "RCT",
  SUPPLIER_PAYMENT: "PAY",
  CUSTOMER_REFUND: "CRF",
  SUPPLIER_REFUND: "SRF",
  EXPENSE: "EXP",
  ACCOUNT_TRANSFER: "TRF",
  ACCOUNT_ADJUSTMENT: "CBA",
} as const satisfies Record<DocumentType, string>;

/** Numbers such as `PUR/26-27/00001` (OQ-08), counted per business, type of document and financial year. */
@Injectable()
export class DocumentNumbersService {
  /**
   * Takes the next number. Call it last: the counter stays locked until the transaction ends. If that
   * fails, the number is free again, so there are no gaps.
   */
  async next(tx: TenantClient, tenantId: string, type: keyof typeof SERIES, year: FinancialYear): Promise<string> {
    const prefix = `${SERIES[type]}/${yearsOf(year)}/`;
    const [taken] = await tx.$queryRaw<{ prefix: string; number: number }[]>`
      INSERT INTO document_sequences AS s
        (id, tenant_id, financial_year_id, document_type, prefix, next_number, updated_at)
      VALUES (${randomUUID()}::uuid, ${tenantId}::uuid, ${year.id}::uuid, ${type}::"DocumentType", ${prefix}, 2, now())
      ON CONFLICT (tenant_id, financial_year_id, document_type)
        DO UPDATE SET next_number = s.next_number + 1, updated_at = now()
      RETURNING s.prefix, s.next_number - 1 AS number`;
    if (!taken) throw new Error("No document number");
    return `${taken.prefix}${String(taken.number).padStart(5, "0")}`;
  }
}
