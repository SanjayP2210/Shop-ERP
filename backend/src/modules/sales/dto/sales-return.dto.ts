import { Type } from "class-transformer";
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsOptional, IsUUID, ValidateNested } from "class-validator";
import {
  IsBusinessDate,
  IsId,
  IsLine,
  IsOmittable,
  IsPositiveDecimalString,
  IsText,
} from "../../../common/decorators/validation.decorators.ts";
import { DocumentQueryDto } from "../../../common/dto/document-query.dto.ts";
import { ReturnDisposition } from "../../../generated/prisma/enums.ts";

/** A quantity of one invoice line that came back in one condition. */
export class SalesReturnItemDto {
  @IsId()
  saleItemId!: string;

  @IsPositiveDecimalString(18, 3)
  quantity!: string;

  /** Only SELLABLE goods go back into stock. */
  @IsIn(Object.values(ReturnDisposition))
  disposition!: ReturnDisposition;
}

abstract class OptionalReturnFields {
  @IsOptional()
  @IsText(2000)
  notes?: string | null;
}

export class CreateSalesReturnDto extends OptionalReturnFields {
  @IsId()
  saleId!: string;

  @IsBusinessDate()
  returnDate!: string;

  @IsLine(500)
  reason!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => SalesReturnItemDto)
  items!: SalesReturnItemDto[];
}

/** Fields left out stay as they are. `items` replaces all of them. The invoice cannot be changed. */
export class UpdateSalesReturnDto extends OptionalReturnFields {
  @IsOmittable()
  @IsBusinessDate()
  returnDate?: string;

  @IsOmittable()
  @IsLine(500)
  reason?: string;

  @IsOmittable()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => SalesReturnItemDto)
  items?: SalesReturnItemDto[];
}

/** `search` finds the credit note number, the invoice number and the name of the customer. */
export class ListSalesReturnsDto extends DocumentQueryDto {
  @IsIn(["returnDate", "createdAt"])
  sortBy: "returnDate" | "createdAt" = "createdAt";

  @IsOptional()
  @IsUUID()
  saleId?: string;

  @IsOptional()
  @IsUUID()
  customerId?: string;
}
