import { Type } from "class-transformer";
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsOptional, IsUUID, ValidateNested } from "class-validator";
import {
  IsBusinessDate,
  IsId,
  IsLine,
  IsOmittable,
  IsPositiveDecimalString,
  IsSignedDecimalString,
  IsText,
} from "../../../common/decorators/validation.decorators.ts";
import { DocumentQueryDto } from "../../../common/dto/document-query.dto.ts";

/** Product, batch, price and tax are those of the purchase line. */
export class PurchaseReturnItemDto {
  @IsId()
  purchaseItemId!: string;

  @IsPositiveDecimalString(18, 3)
  quantity!: string;
}

abstract class OptionalReturnFields {
  @IsOptional()
  @IsText(2000)
  notes?: string | null;

  @IsOptional()
  @IsLine(50)
  supplierCreditNoteNumber?: string | null;

  /** To match the credit note of the supplier. At most 1.00 up or down. */
  @IsOmittable()
  @IsSignedDecimalString(18, 2)
  roundOff?: string;
}

export class CreatePurchaseReturnDto extends OptionalReturnFields {
  @IsId()
  purchaseId!: string;

  @IsBusinessDate()
  returnDate!: string;

  @IsText(500)
  reason!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => PurchaseReturnItemDto)
  items!: PurchaseReturnItemDto[];
}

/** Fields left out stay as they are. `items` replaces all of them. A return stays with its purchase. */
export class UpdatePurchaseReturnDto extends OptionalReturnFields {
  @IsOmittable()
  @IsBusinessDate()
  returnDate?: string;

  @IsOmittable()
  @IsText(500)
  reason?: string;

  @IsOmittable()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => PurchaseReturnItemDto)
  items?: PurchaseReturnItemDto[];
}

/** `search` finds the number of the return, of the purchase and of the credit note, and the supplier's name. */
export class ListPurchaseReturnsDto extends DocumentQueryDto {
  @IsIn(["returnDate", "createdAt"])
  sortBy: "returnDate" | "createdAt" = "createdAt";

  @IsOptional()
  @IsUUID()
  supplierId?: string;

  @IsOptional()
  @IsUUID()
  purchaseId?: string;
}
