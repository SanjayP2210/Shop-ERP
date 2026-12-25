import { IsOptional } from "class-validator";
import { IsBusinessDate, IsDecimalString, IsId, IsLine } from "../../../common/decorators/validation.decorators.ts";

export class CreateBatchDto {
  @IsId()
  productId!: string;

  @IsLine(100)
  batchNumber!: string;

  @IsOptional()
  @IsBusinessDate()
  expiryDate?: string | null;

  @IsOptional()
  @IsDecimalString(18, 4)
  mrp?: string | null;
}
