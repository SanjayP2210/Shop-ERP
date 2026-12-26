import { Decimal } from "decimal.js";

// Exact arithmetic for previews, with the rounding of the API (backend/src/common/document-calculation.ts).
// Nothing that is calculated here is sent: the API works out every amount itself.

/** The default of decimal.js keeps 20 digits, which is less than a price times a quantity can have. */
export const Exact = Decimal.clone({ precision: 80, rounding: Decimal.ROUND_HALF_UP });
export const ZERO = new Exact(0);
export const sum = (values: readonly Decimal[]) => values.reduce((total, value) => total.plus(value), ZERO);
export const isPositive = (value: string) => new Exact(value).greaterThan(0);
export const toMoney = (value: Decimal) => value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

/** A number that is typed completely. Anything else is undefined, and an empty one is 0 if that is allowed. */
export function parse(text: string, { empty = false, signed = false } = {}): Decimal | undefined {
  const value = text.trim();
  if (value === "") return empty ? ZERO : undefined;
  if (!signed && value.startsWith("-")) return undefined;
  return /^-?\d{1,18}(?:\.\d+)?$/.test(value) ? new Exact(value) : undefined;
}

/** Divides a discount over lines in proportion to their amounts, so that the parts add up exactly. */
export function apportion(discount: Decimal, amounts: readonly Decimal[]): Decimal[] {
  const total = sum(amounts);
  if (discount.isZero() || total.isZero()) return amounts.map(() => ZERO);
  const parts = amounts.map((amount, index) => {
    const share = discount.times(amount).dividedBy(total);
    const part = share.toDecimalPlaces(2, Decimal.ROUND_DOWN);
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

export const isMore = (left: string, right: string) => parse(left)?.greaterThan(right) ?? false;

/** The line of a document that goods go back from. Amounts are absent for users who may not see them. */
export interface OriginalLine {
  quantity: string;
  returnedQuantity: string;
  taxableAmount?: string;
  cgstAmount?: string;
  sgstAmount?: string;
  igstAmount?: string;
}

/** What can still go back, as the API checks it. */
export const returnable = ({ quantity, returnedQuantity }: Pick<OriginalLine, "quantity" | "returnedQuantity">) =>
  new Exact(quantity).minus(returnedQuantity).toFixed();

/** Whether a completely typed quantity is more than can still go back. */
export function exceedsReturnable(line: Pick<OriginalLine, "quantity" | "returnedQuantity">, quantity: string) {
  return parse(quantity)?.greaterThan(returnable(line)) ?? false;
}

/** What is credited for a quantity of a line, with tax. Undefined without a valid quantity or amounts. */
export function creditOf(line: OriginalLine, quantityText: string): string | undefined {
  const quantity = parse(quantityText);
  const { taxableAmount, cgstAmount, sgstAmount, igstAmount } = line;
  const amounts = [taxableAmount, cgstAmount, sgstAmount, igstAmount];
  if (!quantity || exceedsReturnable(line, quantityText)) return undefined;
  if (amounts.some((amount) => amount === undefined)) return undefined;
  const before = new Exact(line.returnedQuantity);
  const creditedAt = (amount: string, returned: Decimal) =>
    toMoney(new Exact(amount).times(returned).dividedBy(line.quantity));
  return sum(
    amounts.map((amount = "0") => creditedAt(amount, before.plus(quantity)).minus(creditedAt(amount, before))),
  ).toFixed(2);
}
