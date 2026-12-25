import { IsBoolean, IsTimeZone, Matches, MaxLength, ValidateIf } from "class-validator";
import { IsOmittable } from "../../../common/decorators/validation.decorators.ts";

/** At least one setting: without the other one, the time zone is required. */
export class UpdateSettingsDto {
  /** An IANA name such as Asia/Kolkata. Node.js would also accept an offset such as +05:30. */
  @ValidateIf(
    (settings: UpdateSettingsDto, timezone) => timezone !== undefined || settings.salesPricesIncludeTax === undefined,
  )
  @IsTimeZone()
  @Matches(/^[A-Za-z]/, { message: "timezone must be an IANA time zone name" })
  @MaxLength(64)
  timezone?: string;

  /** Whether the selling prices of new sales include GST. */
  @IsOmittable()
  @IsBoolean()
  salesPricesIncludeTax?: boolean;
}
