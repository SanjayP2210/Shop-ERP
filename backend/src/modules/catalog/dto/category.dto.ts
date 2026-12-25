import { IsOptional } from "class-validator";
import { IsLine, IsOmittable, IsText } from "../../../common/decorators/validation.decorators.ts";

export class CreateCategoryDto {
  @IsLine(100)
  name!: string;

  @IsOptional()
  @IsText(2000)
  description?: string | null;
}

/** Fields left out stay as they are. `null` clears the description. */
export class UpdateCategoryDto {
  @IsOmittable()
  @IsLine(100)
  name?: string;

  @IsOptional()
  @IsText(2000)
  description?: string | null;
}
