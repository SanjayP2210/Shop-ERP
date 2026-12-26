import { IsIn, IsOptional } from "class-validator";
import { IsLine } from "../../../common/decorators/validation.decorators.ts";
import { PaymentMethodKind, RecordStatus } from "../../../generated/prisma/enums.ts";

export class CreatePaymentMethodDto {
  @IsLine(100)
  name!: string;

  /** Decides which details a payment needs. It never changes, as payments rely on it. */
  @IsIn(Object.values(PaymentMethodKind))
  kind!: PaymentMethodKind;
}

export class UpdatePaymentMethodDto {
  @IsLine(100)
  name!: string;
}

export class ListPaymentMethodsDto {
  /** Active and inactive methods if left out. */
  @IsOptional()
  @IsIn(Object.values(RecordStatus))
  status?: RecordStatus;
}
