import { IsIn, IsOptional, IsUUID } from "class-validator";
import {
  IsBusinessDate,
  IsId,
  IsLine,
  IsPositiveDecimalString,
  IsText,
} from "../../../common/decorators/validation.decorators.ts";
import { PageQueryDto } from "../../../common/dto/page-query.dto.ts";
import { PostingStatus } from "../../../generated/prisma/enums.ts";

/** `DUE` is still to be paid, by a customer or to a supplier. `ADVANCE` was paid beforehand. */
export const OPENING_BALANCE_KINDS = ["DUE", "ADVANCE"] as const;
export type OpeningBalanceKind = (typeof OPENING_BALANCE_KINDS)[number];
const PARTY_KINDS = ["customer", "supplier"] as const;

export class CreateOpeningBalanceDto {
  @IsIn(PARTY_KINDS)
  partyKind!: (typeof PARTY_KINDS)[number];

  @IsId()
  partyId!: string;

  @IsIn(OPENING_BALANCE_KINDS)
  kind!: OpeningBalanceKind;

  @IsPositiveDecimalString(18, 2)
  amount!: string;

  @IsBusinessDate()
  balanceDate!: string;

  @IsOptional()
  @IsText(2000)
  notes?: string | null;
}

export class ReverseDto {
  @IsLine(500)
  reason!: string;
}

export class ListOpeningBalancesDto extends PageQueryDto {
  @IsOptional()
  @IsIn(PARTY_KINDS)
  partyKind?: (typeof PARTY_KINDS)[number];

  @IsOptional()
  @IsUUID()
  partyId?: string;

  @IsOptional()
  @IsIn(Object.values(PostingStatus))
  status?: PostingStatus;
}
