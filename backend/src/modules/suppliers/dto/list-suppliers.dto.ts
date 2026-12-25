import { IsEnum, IsIn, IsOptional } from "class-validator";
import { SupplierType } from "../../../generated/prisma/enums.ts";
import { ListPartiesDto } from "../../parties/index.ts";

const SORTABLE = ["name", "supplierCode", "createdAt", "updatedAt"] as const;

export class ListSuppliersDto extends ListPartiesDto {
  @IsOptional()
  @IsEnum(SupplierType)
  supplierType?: SupplierType;

  @IsIn(SORTABLE)
  sortBy: (typeof SORTABLE)[number] = "name";
}
