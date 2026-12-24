import { IsNotEmpty, IsString, MaxLength } from "class-validator";

export class ChangeRoleDto {
  /** The code of a role of the business, for example STAFF. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  role!: string;
}
