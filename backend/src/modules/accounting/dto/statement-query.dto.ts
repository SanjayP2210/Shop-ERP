import { IsOptional } from "class-validator";
import { IsBusinessDate } from "../../../common/decorators/validation.decorators.ts";
import { PageQueryDto } from "../../../common/dto/page-query.dto.ts";

/** Dates of the entries, both included. */
export class StatementQueryDto extends PageQueryDto {
  @IsOptional()
  @IsBusinessDate()
  dateFrom?: string;

  @IsOptional()
  @IsBusinessDate()
  dateTo?: string;
}
