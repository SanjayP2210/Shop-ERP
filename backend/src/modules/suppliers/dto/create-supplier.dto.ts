import { Required } from "../../parties/index.ts";
import { UpdateSupplierDto } from "./update-supplier.dto.ts";

/** The rules of {@link UpdateSupplierDto}. Without a code, the supplier gets the next free one, and without a state that of its GSTIN or
 * of the business. */
export class CreateSupplierDto extends UpdateSupplierDto {
  @Required()
  declare name: string;
}
