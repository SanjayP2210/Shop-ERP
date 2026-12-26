import { IsIn, IsOptional, Matches } from "class-validator";
import { IsBusinessDate, IsId, IsLine, IsOmittable, IsText } from "../../../common/decorators/validation.decorators.ts";
import { PageQueryDto } from "../../../common/dto/page-query.dto.ts";
import { FinancialAccountKind, RecordStatus } from "../../../generated/prisma/enums.ts";

abstract class AccountDetailsDto {
  @IsOptional()
  @IsLine(100)
  bankName?: string | null;

  /** Never the whole number (CB-27). */
  @IsOptional()
  @Matches(/^[0-9]{4}$/, { message: "$property must be the last 4 digits of the account number, and nothing else" })
  accountNumberLast4?: string | null;

  @IsOptional()
  @IsText(2000)
  notes?: string | null;
}

export class CreateFinancialAccountDto extends AccountDetailsDto {
  @IsLine(100)
  name!: string;

  @IsIn(Object.values(FinancialAccountKind))
  kind!: FinancialAccountKind;
}

export class UpdateFinancialAccountDto extends AccountDetailsDto {
  @IsOmittable()
  @IsLine(100)
  name?: string;
}

export class SetDefaultAccountDto {
  @IsId()
  financialAccountId!: string;
}

export class ListFinancialAccountsDto {
  @IsOptional()
  @IsIn(Object.values(FinancialAccountKind))
  kind?: FinancialAccountKind;

  /** Active and inactive accounts if left out. */
  @IsOptional()
  @IsIn(Object.values(RecordStatus))
  status?: RecordStatus;
}

/** Dates of the entries, both included. */
export class AccountStatementQueryDto extends PageQueryDto {
  @IsOptional()
  @IsBusinessDate()
  dateFrom?: string;

  @IsOptional()
  @IsBusinessDate()
  dateTo?: string;
}
