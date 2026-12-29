import { IsIn, IsOptional, IsUUID } from "class-validator";
import { IsBusinessDate, IsSearchText } from "../../../common/decorators/validation.decorators.ts";
import { PageQueryDto } from "../../../common/dto/page-query.dto.ts";

/** Dates of the entries, both included. */
export class StatementQueryDto extends PageQueryDto {
  @IsOptional()
  @IsBusinessDate()
  dateFrom?: string;

  @IsOptional()
  @IsBusinessDate()
  dateTo?: string;
}

export const LEDGER_ENTRY_TYPES = [
  "OPENING_BALANCE",
  "SALE",
  "RECEIPT",
  "SALES_RETURN",
  "PURCHASE",
  "PURCHASE_CORRECTION",
  "PAYMENT",
  "PURCHASE_RETURN",
  "REFUND",
  "REVERSAL",
] as const;

/** Entries of one or all customers or suppliers. The filters never change the balance that an entry shows. */
export class LedgerQueryDto extends StatementQueryDto {
  @IsOptional()
  @IsUUID()
  partyId?: string;

  @IsOptional()
  @IsIn(LEDGER_ENTRY_TYPES)
  type?: (typeof LEDGER_ENTRY_TYPES)[number];

  /** Part of the number of the document or of the description, which has the invoice number of a supplier. */
  @IsOptional()
  @IsSearchText()
  search?: string;

  /** By date, and on one date by the order of posting. */
  @IsIn(["asc", "desc"])
  sortOrder: "asc" | "desc" = "desc";
}
