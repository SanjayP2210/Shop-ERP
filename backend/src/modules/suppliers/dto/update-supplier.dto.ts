import { IsEnum, IsOptional } from "class-validator";
import { IsOmittable, IsText } from "../../../common/decorators/validation.decorators.ts";
import { SupplierType } from "../../../generated/prisma/enums.ts";
import { IsPartyCode, PartyDto } from "../../parties/index.ts";

export class UpdateSupplierDto extends PartyDto {
  @IsOmittable()
  @IsPartyCode()
  supplierCode?: string;

  @IsOmittable()
  @IsEnum(SupplierType)
  supplierType?: SupplierType;

  @IsOptional()
  @IsText(1000)
  shippingAddress?: string | null;
}
