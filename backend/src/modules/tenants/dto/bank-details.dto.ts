import { IsOptional, Matches } from "class-validator";
import { IsLine, Trim } from "../../../common/decorators/validation.decorators.ts";

/** Fields left out stay as they are, and `null` clears one. */
export class UpdateBankDetailsDto {
  @IsOptional()
  @IsLine(200)
  accountHolder?: string | null;

  @IsOptional()
  @IsLine(200)
  bankName?: string | null;

  @IsOptional()
  @IsLine(200)
  branch?: string | null;

  @IsOptional()
  @Trim()
  @Matches(/^[0-9]{6,18}$/, { message: "accountNumber must be 6 to 18 digits" })
  accountNumber?: string | null;

  @IsOptional()
  @Trim()
  @Matches(/^[A-Z]{4}0[A-Z0-9]{6}$/, {
    message: "ifsc must be 4 capital letters, a zero, and 6 digits or capital letters",
  })
  ifsc?: string | null;
}
