import { type Decimal, ZERO, exact, sum, toMoney } from "./decimal.ts";

/** What every line of a document has after discounts. */
export interface TaxAmounts {
  taxableAmount: Decimal;
  cgstAmount: Decimal;
  sgstAmount: Decimal;
  igstAmount: Decimal;
}

export const lineTotal = ({ taxableAmount, cgstAmount, sgstAmount, igstAmount }: TaxAmounts): Decimal =>
  sum([taxableAmount, cgstAmount, sgstAmount, igstAmount]);

/**
 * Divides a discount over lines in proportion to their amounts (BR-13), in whole paise. What rounding down
 * leaves over goes to the lines that lost most by it, so that the parts add up exactly. No part exceeds its
 * line, because the discount does not exceed their sum.
 */
export function apportion(discount: Decimal, amounts: readonly Decimal[]): Decimal[] {
  const total = sum(amounts);
  if (discount.isZero() || total.isZero()) return amounts.map(() => ZERO);
  const parts = amounts.map((amount, index) => {
    const share = exact(discount).times(amount).dividedBy(total);
    const part = share.toDecimalPlaces(2, 1); // ROUND_DOWN
    return { index, part, lost: share.minus(part) };
  });
  const paise = discount
    .minus(sum(parts.map(({ part }) => part)))
    .times(100)
    .toNumber();
  const raised = new Set(
    [...parts]
      .sort((a, b) => b.lost.comparedTo(a.lost) || a.index - b.index)
      .slice(0, paise)
      .map(({ index }) => index),
  );
  return parts.map(({ index, part }) => (raised.has(index) ? part.plus("0.01") : part));
}

/**
 * The part of an original document line that a return credits, at the price, discount and tax of that line (BR-24).
 *
 * Each amount is the difference between what is returned after and before this return. So however a line is
 * divided over returns, together they credit exactly its amounts, without a rest from rounding.
 */
export function calculateReturn(
  original: TaxAmounts & { quantity: Decimal },
  returnedBefore: Decimal,
  quantity: Decimal,
): TaxAmounts & { lineTotal: Decimal } {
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
