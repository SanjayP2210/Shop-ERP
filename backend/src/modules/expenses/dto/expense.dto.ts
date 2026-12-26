import { IsBoolean, IsIn, IsOptional, IsUUID } from "class-validator";
import {
  IsBusinessDate,
  IsDecimalString,
  IsGstin,
  IsId,
  IsLine,
  IsOmittable,
  IsPositiveDecimalString,
  IsSearchText,
  IsSignedDecimalString,
  IsText,
} from "../../../common/decorators/validation.decorators.ts";
import { PageQueryDto } from "../../../common/dto/page-query.dto.ts";
import { PostingStatus, RecordStatus } from "../../../generated/prisma/enums.ts";

export class ExpenseCategoryDto {
  @IsLine(100)
  name!: string;
}

export class ListExpenseCategoriesDto {
  /** Active and inactive categories if left out. */
  @IsOptional()
  @IsIn(Object.values(RecordStatus))
  status?: RecordStatus;
}

/** An expense that is paid. The amounts of GST are all given, as on the bill, or all left out. */
export class CreateExpenseDto {
  /** The day of payment, which changes the account. */
  @IsBusinessDate()
  expenseDate!: string;

  /** The date on the bill, which may be before or after the payment. Needed with a bill number. */
  @IsOptional()
  @IsBusinessDate()
  billDate?: string | null;

  @IsId()
  categoryId!: string;

  /** What was paid, GST included. */
  @IsPositiveDecimalString(18, 2)
  amount!: string;

  @IsId()
  paymentMethodId!: string;

  /** The default account of the method if left out. */
  @IsOmittable()
  @IsId()
  financialAccountId?: string;

  @IsOptional()
  @IsLine(200)
  payeeName?: string | null;

  @IsOptional()
  @IsGstin()
  payeeGstin?: string | null;

  @IsOptional()
  @IsLine(50)
  billNumber?: string | null;

  @IsOptional()
  @IsDecimalString(18, 2)
  taxableAmount?: string | null;

  @IsOptional()
  @IsDecimalString(18, 2)
  cgstAmount?: string | null;

  @IsOptional()
  @IsDecimalString(18, 2)
  sgstAmount?: string | null;

  @IsOptional()
  @IsDecimalString(18, 2)
  igstAmount?: string | null;

  /** From -1.00 to 1.00, only with GST, and 0 if left out. */
  @IsOptional()
  @IsSignedDecimalString(18, 2)
  roundOff?: string | null;

  /** Transaction ID of UPI or the bank, or the number of the cheque. */
  @IsOptional()
  @IsLine(100)
  referenceNumber?: string | null;

  /** For a cheque only, and needed there. */
  @IsOptional()
  @IsBusinessDate()
  chequeDate?: string | null;

  @IsOptional()
  @IsLine(500)
  description?: string | null;

  @IsOptional()
  @IsText(2000)
  notes?: string | null;

  /** The user has seen that a similar document exists, and means another one. */
  @IsOmittable()
  @IsBoolean()
  confirmDuplicate?: boolean;

  /** The user has seen that the cash account would be below zero. */
  @IsOmittable()
  @IsBoolean()
  confirmNegativeBalance?: boolean;
}

export class ReverseExpenseDto {
  @IsLine(500)
  reason!: string;

  /** For an expense from before the opening balance of its account, and needed there: whether money moves now. */
  @IsOmittable()
  @IsBoolean()
  moneyMoved?: boolean;
}

/** The newest come first unless asked otherwise. */
export class ListExpensesDto extends PageQueryDto {
  /** Finds the number, the payee, the bill number, the reference and the description. */
  @IsOptional()
  @IsSearchText()
  search?: string;

  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @IsOptional()
  @IsUUID()
  paymentMethodId?: string;

  @IsOptional()
  @IsUUID()
  financialAccountId?: string;

  @IsOptional()
  @IsIn(Object.values(PostingStatus))
  status?: PostingStatus;

  /** Days of payment, both included. */
  @IsOptional()
  @IsBusinessDate()
  expenseDateFrom?: string;

  @IsOptional()
  @IsBusinessDate()
  expenseDateTo?: string;

  /** Dates on the bill, both included. They leave out expenses without one. */
  @IsOptional()
  @IsBusinessDate()
  billDateFrom?: string;

  @IsOptional()
  @IsBusinessDate()
  billDateTo?: string;

  @IsIn(["expenseDate", "billDate"])
  sortBy: "expenseDate" | "billDate" = "expenseDate";

  @IsIn(["asc", "desc"])
  sortOrder: "asc" | "desc" = "desc";
}
