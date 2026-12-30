import { Required } from "../../parties/index.ts";
import { UpdateCustomerDto } from "./update-customer.dto.ts";

/** The rules of {@link UpdateCustomerDto}. Without a code, the customer gets the next free one, and without a state that of its GSTIN or
 * of the business. */
export class CreateCustomerDto extends UpdateCustomerDto {
  @Required()
  declare name: string;
}
