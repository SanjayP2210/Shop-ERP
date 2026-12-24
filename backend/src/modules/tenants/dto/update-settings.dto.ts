import { IsTimeZone, Matches, MaxLength } from "class-validator";

export class UpdateSettingsDto {
  /** An IANA name such as Asia/Kolkata. Node.js would also accept an offset such as +05:30. */
  @IsTimeZone()
  @Matches(/^[A-Za-z]/, { message: "timezone must be an IANA time zone name" })
  @MaxLength(64)
  timezone!: string;
}
