import type { CustomerType } from "../../../generated/prisma/enums.ts";
import { Required } from "../../parties/index.ts";
import { UpdateCustomerDto } from "./update-customer.dto.ts";

/** The rules of {@link UpdateCustomerDto}. Without a code, the customer gets the next free one. */
export class CreateCustomerDto extends UpdateCustomerDto {
  @Required()
  declare name: string;

  @Required()
  declare customerType: CustomerType;

  @Required()
  declare stateCode: string;
}
