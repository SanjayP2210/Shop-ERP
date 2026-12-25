import { IsIn, IsOptional } from "class-validator";
import { DocumentStatus } from "../../generated/prisma/enums.ts";
import { IsBusinessDate, IsSearchText } from "../decorators/validation.decorators.ts";
import { PageQueryDto } from "./page-query.dto.ts";

/** What the lists of documents have in common. The newest come first unless asked otherwise. */
export abstract class DocumentQueryDto extends PageQueryDto {
  @IsOptional()
  @IsSearchText()
  search?: string;

  /** Every status if left out. */
  @IsOptional()
  @IsIn(Object.values(DocumentStatus))
  status?: DocumentStatus;

  /** Dates of the document, both included. */
  @IsOptional()
  @IsBusinessDate()
  dateFrom?: string;

  @IsOptional()
  @IsBusinessDate()
  dateTo?: string;

  @IsIn(["asc", "desc"])
  sortOrder: "asc" | "desc" = "desc";
}
