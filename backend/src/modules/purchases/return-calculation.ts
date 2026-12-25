import { type Decimal, exact, toMoney } from "../../common/decimal.ts";
import { type CalculatedLine, lineTotal } from "./purchase-calculation.ts";

type Amounts = Pick<CalculatedLine, "taxableAmount" | "cgstAmount" | "sgstAmount" | "igstAmount">;

/**
 * The part of a purchase line that a return credits, at the price, discount and tax of that line (BR-24).
 *
 * Each amount is the difference between what is returned after and before this return. So however a line is
 * divided over returns, together they credit exactly its amounts, without a rest from rounding.
 */
export function calculateReturn(
  original: Amounts & { quantity: Decimal },
  returnedBefore: Decimal,
  quantity: Decimal,
): Amounts & { lineTotal: Decimal } {
  const creditedAt = (amount: Decimal, returned: Decimal) =>
    toMoney(exact(amount).times(returned).dividedBy(original.quantity));
  const credit = (amount: Decimal) =>
    creditedAt(amount, exact(returnedBefore).plus(quantity)).minus(creditedAt(amount, returnedBefore));
  const amounts = {
    taxableAmount: credit(original.taxableAmount),
    cgstAmount: credit(original.cgstAmount),
    sgstAmount: credit(original.sgstAmount),
    igstAmount: credit(original.igstAmount),
  };
  return { ...amounts, lineTotal: lineTotal(amounts) };
}
