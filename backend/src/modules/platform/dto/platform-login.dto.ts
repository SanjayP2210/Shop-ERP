import { Transform } from "class-transformer";
import { IsEmail, IsNotEmpty, IsString, MaxLength } from "class-validator";
import { normalizeIdentifier } from "../../../common/identifier.ts";
import { PASSWORD_MAX_LENGTH } from "../../auth/index.ts";

export class PlatformLoginDto {
  @Transform(({ value }: { value: unknown }) => (typeof value === "string" ? normalizeIdentifier(value) : value))
  @IsEmail({}, { message: "email must be an email address" })
  @MaxLength(254)
  email!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(PASSWORD_MAX_LENGTH)
  password!: string;
}
