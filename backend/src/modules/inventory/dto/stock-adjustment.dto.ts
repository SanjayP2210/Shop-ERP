import { IsIn, IsOptional, IsUUID } from "class-validator";
import {
  IsBusinessDate,
  IsDecimalString,
  IsId,
  IsOmittable,
  IsSignedDecimalString,
  IsText,
} from "../../../common/decorators/validation.decorators.ts";
import { DocumentQueryDto } from "../../../common/dto/document-query.dto.ts";
import { StockAdjustmentReason, StockAdjustmentType } from "../../../generated/prisma/enums.ts";

/** The service checks which of these fit together. */
abstract class OptionalAdjustmentFields {
  /** Only for a product with batch tracking, which needs it. */
  @IsOptional()
  @IsId()
  batchId?: string | null;

  /** The change: positive for stock in, negative for stock out. Either this or `countedQuantity`. */
  @IsOmittable()
  @IsSignedDecimalString(18, 3)
  quantity?: string;

  /** What was counted. The server works out the change. */
  @IsOmittable()
  @IsDecimalString(18, 3)
  countedQuantity?: string;

  /** Of stock in only. Without it, the goods come in at the average cost. */
  @IsOptional()
  @IsDecimalString(18, 4)
  unitCost?: string | null;

  /** Required, except for opening stock. */
  @IsOptional()
  @IsIn(Object.values(StockAdjustmentReason))
  reason?: StockAdjustmentReason | null;

  @IsOptional()
  @IsText(2000)
  notes?: string | null;
}

export class CreateStockAdjustmentDto extends OptionalAdjustmentFields {
  @IsOmittable()
  @IsIn(Object.values(StockAdjustmentType))
  adjustmentType?: StockAdjustmentType;

  @IsBusinessDate()
  adjustmentDate!: string;

  @IsId()
  productId!: string;
}

/** Fields left out stay as they are. */
export class UpdateStockAdjustmentDto extends OptionalAdjustmentFields {
  @IsOmittable()
  @IsIn(Object.values(StockAdjustmentType))
  adjustmentType?: StockAdjustmentType;

  @IsOmittable()
  @IsBusinessDate()
  adjustmentDate?: string;

  @IsOmittable()
  @IsId()
  productId?: string;
}

/** `search` finds the number, and the code or name of the product. */
export class ListStockAdjustmentsDto extends DocumentQueryDto {
  @IsIn(["adjustmentDate", "createdAt"])
  sortBy: "adjustmentDate" | "createdAt" = "createdAt";

  @IsOptional()
  @IsUUID()
  productId?: string;

  @IsOptional()
  @IsIn(Object.values(StockAdjustmentType))
  adjustmentType?: StockAdjustmentType;

  @IsOptional()
  @IsIn(Object.values(StockAdjustmentReason))
  reason?: StockAdjustmentReason;
}
