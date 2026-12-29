import { IsBoolean, IsEmail, IsOptional, Matches, MaxLength } from "class-validator";
import {
  IsDrugLicenceNumbers,
  IsGstin,
  IsLine,
  IsOmittable,
  IsPan,
  IsStateCode,
  IsText,
  Trim,
} from "../../../common/decorators/validation.decorators.ts";

/** Fields left out stay as they are. `null` clears a field, except the name. */
export class UpdateBusinessDto {
  @IsOmittable()
  @IsLine(200)
  name?: string;

  @IsOptional()
  @IsLine(200)
  ownerName?: string | null;

  @IsOptional()
  @IsGstin()
  gstin?: string | null;

  /** Whether it is registered under the composition scheme. Counts only with a GSTIN. */
  @IsOmittable()
  @IsBoolean()
  isCompositionTaxpayer?: boolean;

  @IsOptional()
  @IsPan()
  pan?: string | null;

  /** All of them in one text, separated by commas. */
  @IsOptional()
  @IsDrugLicenceNumbers()
  drugLicenceNumbers?: string | null;

  @IsOptional()
  @IsStateCode()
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
  @IsText(1000)
  address?: string | null;
}
