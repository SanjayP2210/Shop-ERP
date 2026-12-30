import { Decimal } from "decimal.js";
import * as z from "zod";

// The rules of the API (backend/src/common/decorators/validation.decorators.ts), to help while typing.
// The API checks everything again. Fields are text, and an empty optional one becomes null.

const pattern = (regex: RegExp, message: string) => z.string().trim().regex(regex, message);
const required = (schema: z.ZodType<string, string>) => z.string().trim().min(1, "This field is required").pipe(schema);
const optional = (schema: z.ZodType<string, string>) =>
  z
    .string()
    .trim()
    .transform((value) => value || null)
    .pipe(schema.nullable());

const line = (max: number) =>
  pattern(new RegExp(`^[^\\p{Cc}\\p{Cs}\\p{Zl}\\p{Zp}]{1,${max}}$`, "u"), `Use one line of at most ${max} characters`);
const text = (max: number) =>
  pattern(new RegExp(`^(?:[^\\p{Cc}\\p{Cs}]|[\\t\\r\\n]){1,${max}}$`, "u"), `Use at most ${max} characters`);
const decimal = (precision: number, scale: number) =>
  pattern(
    new RegExp(`^\\d{1,${precision - scale}}(?:\\.\\d{1,${scale}})?$`),
    `Enter a number of 0 or more, with at most ${scale} decimals and without commas`,
  );

export const requiredLine = (max: number) => required(line(max));
export const optionalLine = (max: number) => optional(line(max));
export const requiredText = (max: number) => required(text(max));
export const optionalText = (max: number) => optional(text(max));
export const requiredDecimal = (precision: number, scale: number) => required(decimal(precision, scale));
export const optionalDecimal = (precision: number, scale: number) => optional(decimal(precision, scale));

export const positiveDecimal = (precision: number, scale: number) =>
  requiredDecimal(precision, scale).refine((value) => /[1-9]/.test(value), "Enter a number above 0");
/** An amount that may be left empty and then is 0. */
export const amountOrZero = (precision: number, scale: number) =>
  optionalDecimal(precision, scale).transform((value) => value ?? "0");
/** To match a total of the supplier. The API allows up to 1.00 in both directions. */
export const roundOff = optional(
  pattern(/^-?(?:0(?:\.\d{1,2})?|1(?:\.0{1,2})?)$/, "Enter an amount from -1.00 to 1.00"),
).transform((value) => value ?? "0");

/** A date that exists, as `YYYY-MM-DD` from 1900 to 2099. */
export const isBusinessDate = (value: string) =>
  /^(?:19|20)\d{2}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(value)) &&
  new Date(value).toISOString().startsWith(value);
const businessDate = z.string().refine(isBusinessDate, "Enter a date that exists");
export const requiredDate = required(businessDate);
export const optionalDate = optional(businessDate);

export const percentage = required(
  pattern(/^(?:\d{1,2}(?:\.\d{1,4})?|100(?:\.0{1,4})?)$/, "Enter a rate from 0 to 100, with at most 4 decimals"),
);
/** Of a bank account. The whole number is never asked for, and the API refuses it. */
export const lastFourDigits = optional(pattern(/^[0-9]{4}$/, "Enter the last 4 digits, and never the whole number"));
/** The whole number, only for the bank details that customers of the business pay to. */
export const bankAccountNumber = optional(pattern(/^[0-9]{6,18}$/, "Enter 6 to 18 digits, without spaces"));
export const hsnCode = optional(pattern(/^(?:\d{2}|\d{4}|\d{6}|\d{8})$/, "Enter 2, 4, 6 or 8 digits"));

/** Codes are saved in capitals, so the user may type either. */
const capitals = (schema: z.ZodType<string, string>) =>
  z
    .string()
    .transform((value) => value.toUpperCase())
    .pipe(schema);

export const gstin = capitalsOptional(
  pattern(/^[0-9]{2}[0-9A-Z]{13}$/, "Enter 15 characters: 2 digits, then 13 digits or letters"),
);
export const ifsc = capitalsOptional(
  pattern(/^[A-Z]{4}0[A-Z0-9]{6}$/, "Enter 11 characters: 4 letters, a zero, and 6 letters or digits"),
);
export const pan = capitalsOptional(
  pattern(/^[A-Z]{5}[0-9]{4}[A-Z]$/, "Enter 10 characters: 5 letters, 4 digits and a letter"),
);
/** Of the FSSAI. */
export const foodLicenceNumber = optional(pattern(/^[0-9]{14}$/, "Enter 14 digits"));

/** Several numbers in one field, separated by commas. Spaces around them, empty parts and repeats are dropped. */
export const drugLicenceNumbers = z
  .string()
  .transform((value) => {
    const numbers = value
      .split(",")
      .map((number) => number.trim())
      .filter(Boolean);
    return [...new Set(numbers)].join(",") || null;
  })
  .pipe(
    pattern(
      /^[0-9A-Za-z][0-9A-Za-z ./()-]{0,49}(?:,[0-9A-Za-z][0-9A-Za-z ./()-]{0,49})*$/,
      "Use letters, digits, spaces or . / ( ) - and separate the numbers with commas",
    )
      .max(500, "Use at most 500 characters")
      .nullable(),
  );
export const postalCode = capitalsOptional(
  pattern(/^[0-9A-Z][0-9A-Z -]{1,8}[0-9A-Z]$/, "Enter 3 to 10 digits, letters, spaces or hyphens"),
);
export const country = capitalsOptional(pattern(/^[A-Z]{2}$/, "Enter a two-letter code, for example IN"));

const code = pattern(
  /^[0-9A-Z][0-9A-Z./_-]{0,49}$/,
  "Use at most 50 letters, digits or . / _ -, starting with a letter or digit",
);
export const requiredCode = capitals(required(code));
export const optionalCode = capitalsOptional(code);

export const stateCode = required(pattern(/^[0-9]{2}$/, "Choose a state"));
export const optionalStateCode = optional(pattern(/^[0-9]{2}$/, "Choose a state"));
export const email = optional(z.email("Enter a valid email address").max(254));

/** The API stores phone numbers without separators. */
export const phone = z
  .string()
  .transform((value) => value.replace(/[\s()-]/g, "") || null)
  .pipe(pattern(/^\+?[0-9]{6,15}$/, "Enter a phone number of 6 to 15 digits").nullable());

/** By the rule of the API, for what a counter sale asks. Takes a number without spaces and brackets. */
export const isMobileNumber = (number: string) => /^(?:\+?91|0)?[6-9][0-9]{9}$/.test(number);

function capitalsOptional(schema: z.ZodType<string, string>) {
  return z
    .string()
    .transform((value) => value.toUpperCase())
    .pipe(optional(schema));
}

/**
 * Checks of several fields also run while one of them is empty or wrong, which has its own message. They must
 * then find nothing, and not fail: a check that throws leaves the form without any message.
 */
export const isNumber = (value: string) => /^\d+(?:\.\d+)?$/.test(value);
export const isLess = (left: string, right: string) =>
  isNumber(left) && isNumber(right) && new Decimal(left).lessThan(right);
/** For example 12 and 12.00. Nothing is the same as a number that is missing. */
export const isSameNumber = (left: string, right: string | undefined) =>
  right !== undefined && isNumber(left) && isNumber(right) && new Decimal(left).equals(right);
export const hasMoreDecimals = (value: string, decimalPlaces: number) =>
  isNumber(value) && new Decimal(value).decimalPlaces() > decimalPlaces;

/**
 * The fields that a user changed, as they are saved. Only these are sent, so that a form does not overwrite what
 * somebody else saved meanwhile, and does not send fields that the user may not change.
 */
export function changedFields<Output extends object>(
  initial: object,
  current: object,
  output: Output,
): Partial<Output> {
  const before = initial as Record<string, unknown>;
  const now = current as Record<string, unknown>;
  const isChanged = (key: string) => JSON.stringify(before[key]) !== JSON.stringify(now[key]);
  return Object.fromEntries(Object.entries(output).filter(([key]) => isChanged(key))) as Partial<Output>;
}
