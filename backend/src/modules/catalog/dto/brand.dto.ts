import { IsLine, IsOmittable } from "../../../common/decorators/validation.decorators.ts";

export class CreateBrandDto {
  @IsLine(100)
  name!: string;
}

export class UpdateBrandDto {
  @IsOmittable()
  @IsLine(100)
  name?: string;
}
