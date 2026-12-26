import { Decimal } from "decimal.js";
import type { SupplyType } from "./api";

// A preview of what the API calculates, in the same order and with the same rounding, so that a mistake is
// noticed while typing. Nothing of it is sent: the API works out every amount itself. The originals are
// backend/src/modules/purchases/purchase-calculation.ts and backend/src/common/document-calculation.ts.

/** The default of decimal.js keeps 20 digits, which is less than a price times a quantity can have. */
const Exact = Decimal.clone({ precision: 80, rounding: Decimal.ROUND_HALF_UP });
const ZERO = new Exact(0);
const sum = (values: readonly Decimal[]) => values.reduce((total, value) => total.plus(value), ZERO);
const toMoney = (value: Decimal) => value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

/** A number that is typed completely. Anything else is undefined, and an empty one is 0 if that is allowed. */
function parse(text: string, { empty = false, signed = false } = {}): Decimal | undefined {
  const value = text.trim();
  if (value === "") return empty ? ZERO : undefined;
  if (!signed && value.startsWith("-")) return undefined;
  return /^-?\d{1,18}(?:\.\d+)?$/.test(value) ? new Exact(value) : undefined;
}

export interface LineValues {
  quantity: string;
  unitPrice: string;
  discountAmount: string;
  gstRate: string;
}

export interface Preview {
  subtotal: string;
  discountAmount: string;
  taxableAmount: string;
  cgstAmount: string;
  sgstAmount: string;
  igstAmount: string;
  totalTax: string;
  roundOff: string;
  grandTotal: string;
}

/** Quantity times price, less the discount of the line. Undefined while something is missing or wrong. */
export function lineAmount({ quantity, unitPrice, discountAmount }: LineValues): string | undefined {
  const amounts = [parse(quantity), parse(unitPrice), parse(discountAmount, { empty: true })] as const;
  const [count, price, discount] = amounts;
  if (!count || !price || !discount) return undefined;
  const net = toMoney(count.times(price)).minus(discount);
  return net.isNegative() ? undefined : net.toFixed(2);
}

/** Divides a discount over lines in proportion to their amounts, so that the parts add up exactly. */
function apportion(discount: Decimal, amounts: readonly Decimal[]): Decimal[] {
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

/**
 * The amounts of a bill while it is entered. Undefined while a number is missing or wrong, because a total
 * without some of the lines would mislead.
 *
 * @param supplyType Unknown if the user may not see the state of the business. The tax is then not divided, and
 *   can differ from that of the API by a paisa on each line.
 */
export function previewBill(
  lines: readonly LineValues[],
  invoiceDiscount: string,
  roundOffText: string,
  supplyType: SupplyType | undefined,
): Preview | undefined {
  const billDiscount = parse(invoiceDiscount, { empty: true });
  const roundOff = parse(roundOffText, { empty: true, signed: true });
  if (!billDiscount || !roundOff || roundOff.abs().greaterThan(1) || lines.length === 0) return undefined;

  const entered: { gross: Decimal; net: Decimal; discount: Decimal; gstRate: Decimal }[] = [];
  for (const line of lines) {
    const net = lineAmount(line);
    const gstRate = parse(line.gstRate);
    if (net === undefined || !gstRate || gstRate.greaterThan(100)) return undefined;
    const discount = new Exact(line.discountAmount.trim() || 0);
    entered.push({ net: new Exact(net), gross: discount.plus(net), discount, gstRate });
  }
  const nets = entered.map(({ net }) => net);
  if (sum(nets).lessThan(billDiscount)) return undefined;

  const shares = apportion(billDiscount, nets);
  const taxed = entered.map(({ net, gstRate }, index) => {
    const taxable = net.minus(shares[index] ?? ZERO);
    const tax = (rate: Decimal) => toMoney(taxable.times(rate).dividedBy(100));
    if (supplyType !== "INTRA_STATE") return { taxable, half: ZERO, igst: tax(gstRate) };
    return { taxable, half: tax(gstRate.dividedBy(2)), igst: ZERO };
  });
  const taxable = sum(taxed.map((line) => line.taxable));
  const half = sum(taxed.map((line) => line.half));
  const igst = sum(taxed.map((line) => line.igst));
  const totalTax = half.times(2).plus(igst);
  const text = (value: Decimal) => value.toFixed(2);
  return {
    subtotal: text(sum(entered.map(({ gross }) => gross))),
    discountAmount: text(sum(entered.map(({ discount }) => discount)).plus(billDiscount)),
    taxableAmount: text(taxable),
    cgstAmount: text(half),
    sgstAmount: text(half),
    igstAmount: text(igst),
    totalTax: text(totalTax),
    roundOff: text(roundOff),
    grandTotal: text(taxable.plus(totalTax).plus(roundOff)),
  };
}

/** The line of a bill that goods go back from. Amounts are absent for users who may not see costs. */
interface OriginalLine {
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

export const isMore = (left: string, right: string) => parse(left)?.greaterThan(right) ?? false;

/** What the supplier credits for a quantity of a line, with tax. Undefined without a valid quantity or amounts. */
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
