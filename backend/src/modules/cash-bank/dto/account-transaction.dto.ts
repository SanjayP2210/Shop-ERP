import { IsBoolean, IsIn, IsOptional, IsUUID } from "class-validator";
import {
  IsBusinessDate,
  IsDecimalString,
  IsId,
  IsLine,
  IsOmittable,
  IsPositiveDecimalString,
  IsText,
} from "../../../common/decorators/validation.decorators.ts";
import { PageQueryDto } from "../../../common/dto/page-query.dto.ts";
import { AccountAdjustmentType, MoneyDirection, PostingStatus } from "../../../generated/prisma/enums.ts";

export class CreateAccountTransferDto {
  @IsBusinessDate()
  transferDate!: string;

  @IsId()
  fromAccountId!: string;

  @IsId()
  toAccountId!: string;

  @IsPositiveDecimalString(18, 2)
  amount!: string;

  @IsOptional()
  @IsLine(100)
  referenceNumber?: string | null;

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

export class CreateAccountAdjustmentDto {
  @IsIn(Object.values(AccountAdjustmentType))
  adjustmentType!: AccountAdjustmentType;

  /** An opening balance is the balance at the start of this day. */
  @IsBusinessDate()
  adjustmentDate!: string;

  @IsId()
  financialAccountId!: string;

  /** Needed for a count difference and for other money. */
  @IsOmittable()
  @IsIn(Object.values(MoneyDirection))
  direction?: MoneyDirection;

  /** Zero only for an opening balance. */
  @IsDecimalString(18, 2)
  amount!: string;

  /** Needed for everything but an opening balance. */
  @IsOptional()
  @IsText(2000)
  notes?: string | null;

  @IsOmittable()
  @IsBoolean()
  confirmNegativeBalance?: boolean;
}

export class ReverseAccountTransactionDto {
  @IsLine(500)
  reason!: string;

  /** For something from before the opening balance, and needed there: whether money moves again now. */
  @IsOmittable()
  @IsBoolean()
  moneyMoved?: boolean;
}

/** The newest come first unless asked otherwise. */
abstract class ListAccountTransactionsDto extends PageQueryDto {
  @IsOptional()
  @IsUUID()
  financialAccountId?: string;

  @IsOptional()
  @IsIn(Object.values(PostingStatus))
  status?: PostingStatus;

  @IsOptional()
  @IsBusinessDate()
  dateFrom?: string;

  @IsOptional()
  @IsBusinessDate()
  dateTo?: string;

  @IsIn(["asc", "desc"])
  sortOrder: "asc" | "desc" = "desc";
}

/** `financialAccountId` finds transfers from and to the account. */
export class ListAccountTransfersDto extends ListAccountTransactionsDto {}

export class ListAccountAdjustmentsDto extends ListAccountTransactionsDto {
  @IsOptional()
  @IsIn(Object.values(AccountAdjustmentType))
  adjustmentType?: AccountAdjustmentType;
}
