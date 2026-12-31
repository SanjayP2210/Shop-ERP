import { IsString, Matches } from "class-validator";

export class CompleteSetupDto {
  @Matches(/^[\w-]{43}$/, { message: "token must be the last part of the setup link" })
  token!: string;

  /** The other rules are in PasswordService, because they depend on the person. */
  @IsString()
  newPassword!: string;
}
