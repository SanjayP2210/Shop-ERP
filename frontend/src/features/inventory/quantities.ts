import { Decimal } from "decimal.js";
import { formatQuantity } from "@/lib/format";

/** A number that is typed completely, or undefined. */
const parse = (text: string) => (/^\d{1,15}(?:\.\d{1,3})?$/.test(text.trim()) ? new Decimal(text.trim()) : undefined);

export const isNegative = (quantity: string) => new Decimal(quantity).isNegative();
export const isZero = (quantity: string) => new Decimal(quantity).isZero();
export const withoutSign = (quantity: string) => new Decimal(quantity).abs().toFixed();
export const negated = (quantity: string) => new Decimal(quantity).negated().toFixed();

/** With a sign in front, because it is a change. */
export const formatChange = (quantity: string) =>
  `${isNegative(quantity) ? "−" : "+"}${formatQuantity(withoutSign(quantity))}`;

/** The stock that a count was compared with. */
export const stockWhenCounted = (counted: string, change: string) => new Decimal(counted).minus(change).toFixed();

/**
 * What an adjustment would do to the stock of now, shown while it is typed. The API works it out itself.
 * Undefined while no valid number is there.
 */
export function previewChange(method: "COUNTED" | "IN" | "OUT", amount: string, stock: string) {
  const typed = parse(amount);
  if (!typed) return undefined;
  const after = method === "COUNTED" ? typed : method === "IN" ? typed.plus(stock) : new Decimal(stock).minus(typed);
  return { change: after.minus(stock).toFixed(), after: after.toFixed() };
}
