import { IsIn, IsOptional, IsUUID, Matches } from "class-validator";
import { Trim } from "../../../common/decorators/validation.decorators.ts";
import { PageQueryDto } from "../../../common/dto/page-query.dto.ts";
import { RecordStatus } from "../../../generated/prisma/enums.ts";

export type SortOrder = "asc" | "desc";

/** What the lists of the catalog have in common. */
export abstract class CatalogQueryDto extends PageQueryDto {
  /** Part of a name or code, in any case. Blank text finds everything. */
  @IsOptional()
  @Trim()
  @Matches(/^[^\p{Cc}\p{Cs}\p{Zl}\p{Zp}]{0,200}$/u, {
    message: "search must be text of at most 200 characters on one line",
  })
  search?: string;

  /** Active and inactive records if left out. */
  @IsOptional()
  @IsIn(Object.values(RecordStatus))
  status?: RecordStatus;

  @IsIn(["asc", "desc"])
  sortOrder: SortOrder = "asc";

  abstract sortBy: string;
}

/** Categories, brands and units. */
export class ListMasterDataDto extends CatalogQueryDto {
  @IsIn(["name", "createdAt", "updatedAt"])
  sortBy: "name" | "createdAt" | "updatedAt" = "name";
}

export class ListProductsDto extends CatalogQueryDto {
  @IsIn(["name", "productCode", "createdAt", "updatedAt"])
  sortBy: "name" | "productCode" | "createdAt" | "updatedAt" = "name";

  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @IsOptional()
  @IsUUID()
  brandId?: string;
}
