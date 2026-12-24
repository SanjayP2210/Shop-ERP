import { IsNotEmpty, IsString, Matches, MaxLength } from "class-validator";
import { PASSWORD_MAX_LENGTH } from "../password.service.ts";

export class LoginDto {
  /** Email address or mobile number. */
  @IsString()
  @MaxLength(254)
  @Matches(/^\P{C}+$/u, { message: "identifier must be an email address or mobile number" })
  identifier!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(PASSWORD_MAX_LENGTH)
  password!: string;
}
