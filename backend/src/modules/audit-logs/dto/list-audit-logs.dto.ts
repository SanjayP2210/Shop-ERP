import { IsOptional, IsUUID, Matches, MaxLength } from "class-validator";
import { IsBusinessDate } from "../../../common/decorators/validation.decorators.ts";
import { PageQueryDto } from "../../../common/dto/page-query.dto.ts";

/** Filters of the audit log, which all have to match. The newest records always come first. */
export class ListAuditLogsDto extends PageQueryDto {
  /** Days in the time zone of the business, both included. */
  @IsOptional()
  @IsBusinessDate()
  from?: string;

  @IsOptional()
  @IsBusinessDate()
  to?: string;

  /** Who acted. */
  @IsOptional()
  @IsUUID()
  userId?: string;

  /** For example `sale.cancel`. One that never happened finds nothing. */
  @IsOptional()
  @MaxLength(100)
  @Matches(/^[a-z]+(?:-[a-z]+)*\.[a-z]+(?:-[a-z]+)*$/, { message: "action must be a code like sale.cancel" })
  action?: string;

  /** For example `purchase_return`. */
  @IsOptional()
  @MaxLength(100)
  @Matches(/^[a-z]+(?:_[a-z]+)*$/, { message: "entityType must be a code like purchase_return" })
  entityType?: string;

  /** Only together with `entityType`, which the service checks. */
  @IsOptional()
  @IsUUID()
  entityId?: string;
}
