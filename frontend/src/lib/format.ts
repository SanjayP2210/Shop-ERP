import { Decimal } from "decimal.js";

// Amounts arrive as decimal strings and stay exact: Intl formats strings without going through a number.
type Numeric = Intl.StringNumericLiteral;
const text = (value: string) => new Decimal(value).toFixed() as Numeric;

const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
const unitPrice = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 4 });
const quantity = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 });
const rate = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 4 });
const day = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "UTC" });
const longDay = new Intl.DateTimeFormat("en-IN", { dateStyle: "full", timeZone: "UTC" });
const moment = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" });

export const NO_VALUE = "—";

export const formatMoney = (value: string) => money.format(text(value));
/** An amount, or a dash for users who may not see it. */
export const formatAmount = (value: string | undefined) => (value === undefined ? NO_VALUE : formatMoney(value));
/** Prices of one unit have up to four decimals. */
export const formatUnitPrice = (value: string) => unitPrice.format(text(value));
export const formatQuantity = (value: string) => quantity.format(text(value));
export const formatPercent = (value: string) => `${rate.format(text(value))}%`;
export const formatCount = (value: number) => quantity.format(value);
/** A date of a document, `YYYY-MM-DD`, which has no time zone. */
export const formatDate = (value: string) => day.format(new Date(`${value}T00:00:00Z`));
/** The same with the day of the week and the whole month. */
export const formatLongDate = (value: string) => longDay.format(new Date(`${value}T00:00:00Z`));
/** A moment, in the time zone of the device. */
export const formatTimestamp = (value: string) => moment.format(new Date(value));

export const addDecimals = (values: readonly string[]) =>
  values.reduce((sum, value) => sum.plus(value), new Decimal(0)).toFixed();

export const subtractDecimals = (value: string, other: string) => new Decimal(value).minus(other).toFixed();

/** Today as `YYYY-MM-DD` in a time zone, or in that of the device. */
export function today(timeZone?: string, now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}
