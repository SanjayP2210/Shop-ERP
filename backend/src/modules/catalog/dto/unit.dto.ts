import { IsInt, Max, Min } from "class-validator";
import { IsLine, IsOmittable } from "../../../common/decorators/validation.decorators.ts";

export class CreateUnitDto {
  @IsLine(50)
  name!: string;

  @IsLine(20)
  symbol!: string;

  /** Decimal places that quantities of this unit may have. None if left out. */
  @IsOmittable()
  @IsInt()
  @Min(0)
  @Max(3)
  decimalPlaces?: number;
}

/** Fields left out stay as they are. */
export class UpdateUnitDto {
  @IsOmittable()
  @IsLine(50)
  name?: string;

  @IsOmittable()
  @IsLine(20)
  symbol?: string;

  @IsOmittable()
  @IsInt()
  @Min(0)
  @Max(3)
  decimalPlaces?: number;
}
