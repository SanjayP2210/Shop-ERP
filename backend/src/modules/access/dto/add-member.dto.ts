import { IsString, Matches, MaxLength } from "class-validator";
import { ChangeRoleDto } from "./change-role.dto.ts";

export class AddMemberDto extends ChangeRoleDto {
  /**
   * How the person signs in: email address or mobile number. Not called `identifier`, because
   * RateLimitGuard would then count attempts per person looked up instead of per user looking.
   */
  @IsString()
  @MaxLength(254)
  @Matches(/^\P{C}+$/u, { message: "emailOrPhone must be an email address or mobile number" })
  emailOrPhone!: string;
}
