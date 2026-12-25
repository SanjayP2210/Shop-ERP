import { Type } from "class-transformer";
import { ArrayMaxSize, IsArray, IsEnum, ValidateNested } from "class-validator";
import { IsOmittable } from "../../../common/decorators/validation.decorators.ts";
import { CustomerType } from "../../../generated/prisma/enums.ts";
import { IsPartyCode, PartyDto } from "../../parties/index.ts";
import { ShippingAddressDto } from "./shipping-address.dto.ts";

export class UpdateCustomerDto extends PartyDto {
  @IsOmittable()
  @IsPartyCode()
  customerCode?: string;

  @IsOmittable()
  @IsEnum(CustomerType)
  customerType?: CustomerType;

  /** Replaces the whole list. An address that is not in it any more is deactivated. */
  @IsOmittable()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ShippingAddressDto)
  shippingAddresses?: ShippingAddressDto[];
}
