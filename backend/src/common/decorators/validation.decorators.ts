import { applyDecorators } from "@nestjs/common";
import { Transform } from "class-transformer";
import { IsUUID, Matches, ValidateBy, ValidateIf, isISO8601 } from "class-validator";

/** Removes surrounding spaces. Anything but text is left to the validators. */
export const Trim = () =>
  Transform(({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value));

/** The field may be left out, but not be null. `@IsOptional()` allows both. */
export const IsOmittable = () => ValidateIf((_, value) => value !== undefined);

// PostgreSQL cannot store NUL or half a surrogate pair, so these are refused with the other control
// characters. The invisible joiners of Indian scripts are neither and stay allowed. The patterns count
// characters as PostgreSQL does. `@MaxLength()` does not, and lets text pass that a column refuses.

/** One line of 1 to `max` characters, without surrounding spaces. */
export const IsLine = (max: number) =>
  applyDecorators(
    Trim(),
    Matches(new RegExp(`^[^\\p{Cc}\\p{Cs}\\p{Zl}\\p{Zp}]{1,${max}}$`, "u"), {
      message: `$property must be text of 1 to ${max} characters on one line`,
    }),
  );

/** Like {@link IsLine}, with line breaks and tabs. */
export const IsText = (max: number) =>
  applyDecorators(
    Trim(),
    Matches(new RegExp(`^(?:[^\\p{Cc}\\p{Cs}]|[\\t\\r\\n]){1,${max}}$`, "u"), {
      message: `$property must be text of 1 to ${max} characters without control characters`,
    }),
  );

/** The same rule as the database: special registrations differ from the pattern of regular taxpayers. */
export const IsGstin = () =>
  applyDecorators(
    Trim(),
    Matches(/^[0-9]{2}[0-9A-Z]{13}$/, {
      message: "$property must be 2 digits followed by 13 digits or capital letters",
    }),
  );

/** The Permanent Account Number: five letters, four digits and a letter. */
export const IsPan = () =>
  applyDecorators(
    Trim(),
    Matches(/^[A-Z]{5}[0-9]{4}[A-Z]$/, {
      message: "$property must be 5 capital letters, 4 digits and a capital letter",
    }),
  );

/** An FSSAI licence or registration number. */
export const IsFoodLicenceNumber = () =>
  applyDecorators(Trim(), Matches(/^[0-9]{14}$/, { message: "$property must be 14 digits" }));

/**
 * One or more drug licence numbers in one text, separated by commas. Spaces around them, empty parts and repeated
 * numbers are dropped, so that the same licences are always stored as the same text.
 */
export const IsDrugLicenceNumbers = () =>
  applyDecorators(
    Transform(({ value }: { value: unknown }) => {
      if (typeof value !== "string") return value;
      const numbers = value
        .split(",")
        .map((number) => number.trim())
        .filter(Boolean);
      return [...new Set(numbers)].join(",");
    }),
    Matches(/^(?=.{1,500}$)[0-9A-Za-z][0-9A-Za-z ./()-]{0,49}(?:,[0-9A-Za-z][0-9A-Za-z ./()-]{0,49})*$/, {
      message:
        "$property must be licence numbers of at most 50 letters, digits, spaces or . / ( ) - each, separated by commas",
    }),
  );

export const IsStateCode = () => Matches(/^[0-9]{2}$/, { message: "$property must be a two-digit GST state code" });

/** The ID of another record, in lower case as PostgreSQL returns it, so that the two can be compared. */
export const IsId = () =>
  applyDecorators(
    Transform(({ value }: { value: unknown }) => (typeof value === "string" ? value.toLowerCase() : value)),
    IsUUID(),
  );

/**
 * A decimal of 0 or more that fits NUMERIC(precision, scale), as text. JSON numbers are refused,
 * because they are floating-point.
 */
export const IsDecimalString = (precision: number, scale: number) =>
  Matches(new RegExp(`^\\d{1,${precision - scale}}(?:\\.\\d{1,${scale}})?$`), {
    message: `$property must be a decimal string of 0 or more, with at most ${precision - scale} digits before and ${scale} after the point`,
  });

/** A percentage from 0 to 100 that fits NUMERIC(7,4), as text. */
export const IsPercentage = () =>
  Matches(/^(?:\d{1,2}(?:\.\d{1,4})?|100(?:\.0{1,4})?)$/, {
    message: "$property must be a decimal string from 0 to 100, with at most 4 digits after the point",
  });

/** The same, above 0. */
export const IsPositiveDecimalString = (precision: number, scale: number) =>
  Matches(new RegExp(`^(?=.*[1-9])\\d{1,${precision - scale}}(?:\\.\\d{1,${scale}})?$`), {
    message: `$property must be a decimal string above 0, with at most ${precision - scale} digits before and ${scale} after the point`,
  });

/** The same, with an optional minus sign. */
export const IsSignedDecimalString = (precision: number, scale: number) =>
  Matches(new RegExp(`^-?\\d{1,${precision - scale}}(?:\\.\\d{1,${scale}})?$`), {
    message: `$property must be a decimal string with at most ${precision - scale} digits before and ${scale} after the point`,
  });

/** A calendar date that exists, as `YYYY-MM-DD`, from 1900 to 2099. */
export const IsBusinessDate = () =>
  ValidateBy({
    name: "isBusinessDate",
    validator: {
      validate: (value: unknown) =>
        typeof value === "string" && /^(?:19|20)\d{2}-\d{2}-\d{2}$/.test(value) && isISO8601(value, { strict: true }),
      defaultMessage: () => "$property must be a date that exists, as YYYY-MM-DD from 1900 to 2099",
    },
  });

/** A time exactly as the API writes it, so that a client can send back what it received. */
export const IsTimestamp = () =>
  ValidateBy({
    name: "isTimestamp",
    validator: {
      validate: (value: unknown) =>
        typeof value === "string" &&
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
        isISO8601(value, { strict: true }),
      defaultMessage: () => "$property must be a time as the API returns it, like 2026-12-25T10:00:00.000Z",
    },
  });

/** What a list is searched for: part of a text, in any case. Blank text finds everything. */
export const IsSearchText = () =>
  applyDecorators(
    Trim(),
    Matches(/^[^\p{Cc}\p{Cs}\p{Zl}\p{Zp}]{0,200}$/u, {
      message: "$property must be text of at most 200 characters on one line",
    }),
  );
