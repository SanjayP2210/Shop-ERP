import { IsEnum, IsIn, IsOptional } from "class-validator";
import { CustomerType } from "../../../generated/prisma/enums.ts";
import { ListPartiesDto } from "../../parties/index.ts";

const SORTABLE = ["name", "customerCode", "createdAt", "updatedAt"] as const;

export class ListCustomersDto extends ListPartiesDto {
  @IsOptional()
  @IsEnum(CustomerType)
  customerType?: CustomerType;

  @IsIn(SORTABLE)
  sortBy: (typeof SORTABLE)[number] = "name";
}
