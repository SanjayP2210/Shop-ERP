import { IsBoolean } from "class-validator";
import { IsId, IsLine, IsOmittable, IsStateCode, IsText } from "../../../common/decorators/validation.decorators.ts";

/** One complete address: a field left out of an existing one is not kept. */
export class ShippingAddressDto {
  /** Of the address to change. Without it, the address is added. */
  @IsOmittable()
  @IsId()
  id?: string;

  /** For example the name of the branch or department. */
  @IsLine(100)
  label!: string;

  @IsText(1000)
  address!: string;

  @IsStateCode()
  stateCode!: string;

  @IsBoolean()
  isDefault = false;
}
