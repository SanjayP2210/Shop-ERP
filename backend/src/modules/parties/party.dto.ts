import { applyDecorators } from "@nestjs/common";
import { Transform } from "class-transformer";
import { IsEmail, IsISO31661Alpha2, IsIn, IsOptional, Matches, MaxLength, ValidateIf } from "class-validator";
import {
  IsDrugLicenceNumbers,
  IsFoodLicenceNumber,
  IsGstin,
  IsLine,
  IsOmittable,
  IsPan,
  IsStateCode,
  IsText,
  Trim,
} from "../../common/decorators/validation.decorators.ts";
import { PageQueryDto } from "../../common/dto/page-query.dto.ts";
import { normalizePhone } from "../../common/identifier.ts";
import { RecordStatus, TradeType } from "../../generated/prisma/enums.ts";
import { MOBILE } from "./duplicates.ts";

/** Makes a field that may be omitted in the base class required. */
export const Required = () => ValidateIf(() => true);

/** Of any country, with or without the country code. At most 15 digits, as in E.164. */
const phoneNumber = (pattern: RegExp, message: string) =>
  applyDecorators(
    Transform(({ value }: { value: unknown }) => (typeof value === "string" ? normalizePhone(value) : value)),
    Matches(pattern, { message }),
  );

export const IsPhone = () => phoneNumber(/^\+?[0-9]{6,15}$/, "$property must be a phone number of 6 to 15 digits");

export const IsMobile = () => phoneNumber(MOBILE, "$property must be a 10-digit Indian mobile number");

/**
 * What suppliers and customers have in common, for a change. Fields left out stay as they are. `null`
 * clears a field, except the name and the state.
 */
export abstract class PartyDto {
  @IsOmittable()
  @IsLine(200)
  name?: string;

  @IsOptional()
  @IsLine(200)
  contactPerson?: string | null;

  @IsOptional()
  @IsPhone()
  phone?: string | null;

  @IsOptional()
  @IsPhone()
  alternatePhone?: string | null;

  @IsOptional()
  @Trim()
  @IsEmail()
  @MaxLength(254)
  email?: string | null;

  @IsOptional()
  @IsGstin()
  gstin?: string | null;

  @IsOptional()
  @IsPan()
  pan?: string | null;

  /** All of them in one text, separated by commas. */
  @IsOptional()
  @IsDrugLicenceNumbers()
  drugLicenceNumbers?: string | null;

  @IsOptional()
  @IsFoodLicenceNumber()
  foodLicenceNumber?: string | null;

  @IsOptional()
  @IsIn(Object.values(TradeType))
  tradeType?: TradeType | null;

  /** Of the billing address. Decides the type of GST, so it is needed even without a GSTIN. */
  @IsOmittable()
  @IsStateCode()
  stateCode?: string;

  @IsOptional()
  @IsText(1000)
  billingAddress?: string | null;

  @IsOptional()
  @IsLine(100)
  city?: string | null;

  /** Of any country. An Indian PIN code has six digits. */
  @IsOptional()
  @Trim()
  @Matches(/^[0-9A-Z][0-9A-Z -]{1,8}[0-9A-Z]$/, {
    message: "postalCode must be 3 to 10 digits, capital letters, spaces or hyphens",
  })
  postalCode?: string | null;

  /** IsISO31661Alpha2 alone would accept lower case, which the database refuses. */
  @IsOptional()
  @Matches(/^[A-Z]{2}$/, { message: "country must be a two-letter code in capitals, for example IN" })
  @IsISO31661Alpha2()
  country?: string | null;

  @IsOptional()
  @IsText(2000)
  notes?: string | null;
}

export abstract class ListPartiesDto extends PageQueryDto {
  /** Part of the name, code, contact person, phone number or GSTIN, in any case. Blank text finds everything. */
  @IsOptional()
  @Trim()
  @Matches(/^[^\p{Cc}\p{Cs}\p{Zl}\p{Zp}]{0,200}$/u, {
    message: "search must be text of at most 200 characters on one line",
  })
  search?: string;

  /** Active and inactive records if left out. */
  @IsOptional()
  @IsIn(Object.values(RecordStatus))
  status?: RecordStatus;

  @IsOptional()
  @IsStateCode()
  stateCode?: string;

  @IsOptional()
  @IsIn(Object.values(TradeType))
  tradeType?: TradeType;

  @IsIn(["asc", "desc"])
  sortOrder: "asc" | "desc" = "asc";
}
