import type { SupplierType } from "../../../generated/prisma/enums.ts";
import { Required } from "../../parties/index.ts";
import { UpdateSupplierDto } from "./update-supplier.dto.ts";

/** The rules of {@link UpdateSupplierDto}. Without a code, the supplier gets the next free one. */
export class CreateSupplierDto extends UpdateSupplierDto {
  @Required()
  declare name: string;

  @Required()
  declare supplierType: SupplierType;

  @Required()
  declare stateCode: string;
}
