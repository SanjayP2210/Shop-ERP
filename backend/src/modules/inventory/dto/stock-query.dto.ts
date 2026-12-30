import { Transform, Type } from "class-transformer";
import { IsBoolean, IsIn, IsInt, IsOptional, IsUUID, Max, Min } from "class-validator";
import { IsBusinessDate, IsSearchText } from "../../../common/decorators/validation.decorators.ts";
import { PageQueryDto } from "../../../common/dto/page-query.dto.ts";
import { RecordStatus, StockMovementType } from "../../../generated/prisma/enums.ts";

export const AVAILABILITIES = ["IN_STOCK", "LOW_STOCK", "OUT_OF_STOCK"] as const;
export type Availability = (typeof AVAILABILITIES)[number];

export const BATCH_STATUSES = ["AVAILABLE", "NEAR_EXPIRY", "EXPIRED", "DEPLETED"] as const;
export type BatchStatus = (typeof BATCH_STATUSES)[number];

/** Which products a list of stock is about. */
export class StockQueryDto extends PageQueryDto {
  /** Part of the name, code or barcode of the product. */
  @IsOptional()
  @IsSearchText()
  search?: string;

  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @IsIn(["name", "productCode"])
  sortBy: "name" | "productCode" = "name";

  @IsIn(["asc", "desc"])
  sortOrder: "asc" | "desc" = "asc";
}

/** The business has no setting for it, so the request says how many days count as near expiry. */
abstract class ExpiryQueryDto extends PageQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(3650)
  withinDays?: number;
}

export class StockStatusQueryDto extends StockQueryDto {
  /** Of the product. Active and inactive ones if left out. */
  @IsOptional()
  @IsIn(Object.values(RecordStatus))
  status?: RecordStatus;

  @IsOptional()
  @IsIn(AVAILABILITIES)
  availability?: Availability;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(3650)
  withinDays?: number;
}

export class BatchQueryDto extends ExpiryQueryDto {
  /** Part of the batch number. */
  @IsOptional()
  @IsSearchText()
  search?: string;

  @IsOptional()
  @IsUUID()
  productId?: string;

  /** `NEAR_EXPIRY` needs `withinDays`. */
  @IsOptional()
  @IsIn(BATCH_STATUSES)
  status?: BatchStatus;

  /** Leaves out batches without stock. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (value === "true" ? true : value === "false" ? false : value))
  @IsBoolean()
  inStock?: boolean;
}

/** Without `withinDays`, only what has expired. */
export class ExpiringStockQueryDto extends ExpiryQueryDto {
  @IsOptional()
  @IsUUID()
  productId?: string;
}

export class StockDetailsQueryDto {
  /** Only this batch, also without stock. All batches with stock if left out. */
  @IsOptional()
  @IsUUID()
  batchId?: string;
}

export class MovementQueryDto extends PageQueryDto {
  @IsOptional()
  @IsUUID()
  batchId?: string;

  @IsOptional()
  @IsIn(Object.values(StockMovementType))
  movementType?: StockMovementType;

  /** Dates of the documents, both included. */
  @IsOptional()
  @IsBusinessDate()
  dateFrom?: string;

  @IsOptional()
  @IsBusinessDate()
  dateTo?: string;
}
