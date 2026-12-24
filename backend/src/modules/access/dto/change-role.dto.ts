import { IsString, Matches, MaxLength } from "class-validator";

export class ChangeRoleDto {
  /** The code of a role of the business, for example STAFF. */
  @IsString()
  @Matches(/^\P{C}+$/u, { message: "role must be the code of a role" })
  @MaxLength(50)
  role!: string;
}
