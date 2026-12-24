import { IsNotEmpty, IsString, MaxLength } from "class-validator";
import { PASSWORD_MAX_LENGTH } from "../password.service.ts";

export class ChangePasswordDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(PASSWORD_MAX_LENGTH)
  currentPassword!: string;

  /** The other rules are in PasswordService, because they depend on the user. */
  @IsString()
  newPassword!: string;
}
