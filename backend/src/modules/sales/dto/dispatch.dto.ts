import { Type } from "class-transformer";
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsOptional, IsUUID, ValidateNested } from "class-validator";
import {
  IsBusinessDate,
  IsId,
  IsPositiveDecimalString,
  IsSearchText,
  IsText,
} from "../../../common/decorators/validation.decorators.ts";
import { PageQueryDto } from "../../../common/dto/page-query.dto.ts";
import { DispatchStatus } from "../../../generated/prisma/enums.ts";

export class DispatchItemDto {
  @IsId()
  saleItemId!: string;

  @IsPositiveDecimalString(18, 3)
  quantity!: string;
}

export class CreateDispatchDto {
  @IsId()
  saleId!: string;

  @IsBusinessDate()
  dispatchDate!: string;

  @IsOptional()
  @IsText(2000)
  remarks?: string | null;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => DispatchItemDto)
  items!: DispatchItemDto[];
}

/** `search` finds the dispatch number, the invoice number and the name of the customer. */
export class ListDispatchesDto extends PageQueryDto {
  @IsOptional()
  @IsSearchText()
  search?: string;

  @IsOptional()
  @IsIn(Object.values(DispatchStatus))
  status?: DispatchStatus;

  @IsOptional()
  @IsUUID()
  saleId?: string;

  @IsOptional()
  @IsUUID()
  customerId?: string;

  @IsOptional()
  @IsBusinessDate()
  dateFrom?: string;

  @IsOptional()
  @IsBusinessDate()
  dateTo?: string;

  @IsIn(["dispatchDate", "dispatchNumber", "createdAt"])
  sortBy: "dispatchDate" | "dispatchNumber" | "createdAt" = "createdAt";

  @IsIn(["asc", "desc"])
  sortOrder: "asc" | "desc" = "desc";
}
