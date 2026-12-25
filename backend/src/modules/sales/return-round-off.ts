import { type Decimal, ZERO, exact } from "../../common/decimal.ts";

/**
 * The round-off of a credit note. Returns are credited line by line, but the invoice was rounded to whole
 * rupees. So the return that brings back the last of the invoice credits exactly what is left of its total,
 * and no earlier return credits more than that. Any other return has no round-off.
 *
 * @param credited By the confirmed returns of the invoice so far.
 * @param amount Of the lines of this return.
 */
export function returnRoundOff(
  invoiceTotal: Decimal,
  credited: Decimal,
  amount: Decimal,
  completesInvoice: boolean,
): Decimal {
  const left = exact(invoiceTotal).minus(credited);
  const rest = left.isNegative() ? ZERO : left;
  return completesInvoice || rest.lessThan(amount) ? rest.minus(amount) : ZERO;
}
