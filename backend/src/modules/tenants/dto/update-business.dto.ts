import { Transform } from "class-transformer";
import { IsEmail, IsNotEmpty, IsOptional, IsString, Matches, MaxLength, ValidateIf } from "class-validator";

const Trim = () => Transform(({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value));

/**
 * PostgreSQL cannot store NUL or half a surrogate pair, so these are refused here. The invisible
 * joiners of Indian scripts are neither and stay allowed.
 *
 * Fields left out stay as they are. `null` clears a field, except the name.
 */
export class UpdateBusinessDto {
  @ValidateIf((_, value) => value !== undefined)
  @Trim()
  @IsString()
  @IsNotEmpty()
  @Matches(/^[^\p{Cc}\p{Cs}]*$/u, { message: "name must not contain control characters" })
  @MaxLength(200)
  name?: string;

  /** The same rule as the database: special registrations differ from the pattern of regular taxpayers. */
  @IsOptional()
  @Trim()
  @Matches(/^[0-9]{2}[0-9A-Z]{13}$/, { message: "gstin must be 2 digits followed by 13 digits or capital letters" })
  gstin?: string | null;

  @IsOptional()
  @Matches(/^[0-9]{2}$/, { message: "stateCode must be a two-digit GST state code" })
  stateCode?: string | null;

  @IsOptional()
  @Trim()
  @IsEmail()
  @MaxLength(254)
  email?: string | null;

  @IsOptional()
  @Trim()
  @Matches(/^\+?[0-9][0-9 ()-]{5,18}$/, { message: "phone must be a phone number" })
  phone?: string | null;

  @IsOptional()
  @Trim()
  @IsString()
  @IsNotEmpty()
  @Matches(/^(?:[^\p{Cc}\p{Cs}]|[\t\r\n])*$/u, { message: "address must not contain control characters" })
  @MaxLength(1000)
  address?: string | null;
}
