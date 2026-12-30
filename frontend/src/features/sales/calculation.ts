import type { Decimal } from "decimal.js";
import { Exact, ZERO, apportion, parse, sum, toMoney } from "@/lib/amounts";
import type { SupplyType } from "./api";

// A preview of what the API calculates, in the same order and with the same rounding, so that a mistake is noticed
// while typing. Nothing of it is sent. The original is backend/src/modules/sales/sales-calculation.ts.

export interface LineValues {
  quantity: string;
  /** Empty for the selling price of the product, which the API then takes. */
  unitPrice: string;
  discountAmount: string;
  gstRate: string;
  /** The selling price on the price basis of the sale. Empty if unknown. */
  listPrice: string;
  /** `gstRate` is that of the product, which its list price can include. That of the line if it is left out. */
  product?: { isSaved?: boolean; gstRate?: string };
}

export interface Preview {
  subtotal: string;
  discountAmount: string;
  invoiceDiscountAmount: string;
  /** What is left after all discounts, with or without GST as the prices are. */
  net: string;
  /** Without these while it is not known whether prices include GST. */
  taxableAmount?: string;
  cgstAmount?: string;
  sgstAmount?: string;
  igstAmount?: string;
  totalTax?: string;
  roundOff?: string;
  grandTotal?: string;
  effectiveDiscountPercent?: string;
  /** In the order of the sale. */
  lines?: { taxableAmount: string; taxAmount: string; total: string }[];
}

/** The price that the line will have. */
export const priceOf = ({ unitPrice, listPrice, product }: Pick<LineValues, "unitPrice" | "listPrice" | "product">) =>
  // For an empty price the API takes the selling price of now, which a saved line does not know.
  unitPrice.trim() || (product?.isSaved ? "" : listPrice);

function parseLine(line: LineValues) {
  const quantity = parse(line.quantity);
  const price = parse(priceOf(line));
  const discount = parse(line.discountAmount, { empty: true });
  if (!quantity || !price || !discount) return undefined;
  const gross = toMoney(quantity.times(price));
  const net = gross.minus(discount);
  return net.isNegative() ? undefined : { quantity, gross, discount, net };
}

/** Quantity times price, less the discount of the line. Undefined while something is missing or wrong. */
export const lineAmount = (line: LineValues): string | undefined => parseLine(line)?.net.toFixed(2);

/**
 * The amounts of a sale while it is entered. Undefined while a number is missing or wrong, because a total without
 * some of the lines would mislead.
 *
 * @param pricesIncludeTax Unknown for users who may not see the settings, before the sale is first saved. No tax
 *   and no total is shown then.
 * @param supplyType Unknown for users who may not see the state of the business. The tax is then not divided.
 */
export function previewSale(
  lines: readonly LineValues[],
  invoiceDiscountText: string,
  pricesIncludeTax: boolean | undefined,
  supplyType: SupplyType | undefined,
): Preview | undefined {
  const invoiceDiscount = parse(invoiceDiscountText, { empty: true });
  if (!invoiceDiscount || lines.length === 0) return undefined;
  const entered = [];
  for (const line of lines) {
    const amounts = parseLine(line);
    if (!amounts) return undefined;
    const { gstRate, listPrice, product } = line;
    const listGstRate = parse(product?.gstRate ?? gstRate);
    entered.push({ ...amounts, gstRate: parse(gstRate), listPrice: parse(listPrice), listGstRate });
  }
  const nets = entered.map(({ net }) => net);
  if (sum(nets).lessThan(invoiceDiscount)) return undefined;

  const text = (value: Decimal) => value.toFixed(2);
  const basic = {
    subtotal: text(sum(entered.map(({ gross }) => gross))),
    discountAmount: text(sum(entered.map(({ discount }) => discount)).plus(invoiceDiscount)),
    invoiceDiscountAmount: text(invoiceDiscount),
    net: text(sum(nets).minus(invoiceDiscount)),
  };
  if (pricesIncludeTax === undefined || entered.some(({ gstRate }) => !gstRate)) return basic;

  const shares = apportion(invoiceDiscount, nets);
  const taxed = entered.map(({ net, gstRate = ZERO }, index) => {
    const amount = net.minus(shares[index] ?? ZERO);
    const divisor = pricesIncludeTax ? gstRate.plus(100) : new Exact(100);
    const tax = (rate: Decimal) => toMoney(amount.times(rate).dividedBy(divisor));
    const intra = supplyType === "INTRA_STATE";
    const half = intra ? tax(gstRate.dividedBy(2)) : ZERO;
    const igst = intra ? ZERO : tax(gstRate);
    const taxable = pricesIncludeTax ? amount.minus(half.times(2)).minus(igst) : amount;
    return { taxable, half, igst };
  });
  const taxable = sum(taxed.map((line) => line.taxable));
  const half = sum(taxed.map((line) => line.half));
  const igst = sum(taxed.map((line) => line.igst));
  const totalTax = half.times(2).plus(igst);
  const beforeRoundOff = taxable.plus(totalTax);
  const grandTotal = beforeRoundOff.toDecimalPlaces(0, Exact.ROUND_HALF_UP);
  return {
    ...basic,
    taxableAmount: text(taxable),
    cgstAmount: text(half),
    sgstAmount: text(half),
    igstAmount: text(igst),
    totalTax: text(totalTax),
    roundOff: text(grandTotal.minus(beforeRoundOff)),
    grandTotal: text(grandTotal),
    effectiveDiscountPercent: effectiveDiscount(entered, invoiceDiscount, pricesIncludeTax),
    lines: taxed.map((line) => {
      const tax = line.half.times(2).plus(line.igst);
      return { taxableAmount: text(line.taxable), taxAmount: text(tax), total: text(line.taxable.plus(tax)) };
    }),
  };
}

/** How far the whole sale is below the list prices of its goods, in percent. Undefined without all list prices. */
function effectiveDiscount(
  lines: readonly {
    quantity: Decimal;
    net: Decimal;
    gstRate?: Decimal;
    listPrice?: Decimal;
    listGstRate?: Decimal;
  }[],
  invoiceDiscount: Decimal,
  pricesIncludeTax: boolean,
): string | undefined {
  if (lines.some(({ listPrice, listGstRate }) => !listPrice || !listGstRate)) return undefined;
  // Each price without its own GST: the list price contains that of the product, and the line can have another rate.
  const withoutTax = (amount: Decimal, rate: Decimal) =>
    pricesIncludeTax ? amount.times(100).dividedBy(rate.plus(100)) : amount;
  // Goods without a list price cannot be measured.
  const priced = lines.filter(({ listPrice }) => !listPrice?.isZero());
  const netTotal = sum(priced.map(({ net }) => net));
  let list = ZERO;
  let sold = ZERO;
  for (const { quantity, net, gstRate = ZERO, listPrice = ZERO, listGstRate = ZERO } of priced) {
    const share = netTotal.isZero() ? ZERO : invoiceDiscount.times(net).dividedBy(netTotal);
    list = list.plus(withoutTax(toMoney(quantity.times(listPrice)), listGstRate));
    sold = sold.plus(withoutTax(net.minus(share), gstRate));
  }
  if (list.isZero() || !sold.lessThan(list)) return "0";
  const percent = list
    .minus(sold)
    .times(100)
    .dividedBy(list)
    .toDecimalPlaces(10, Exact.ROUND_HALF_UP)
    .toDecimalPlaces(4, Exact.ROUND_UP);
  return (percent.greaterThan(100) ? new Exact(100) : percent).toFixed();
}

/** Above this, in percent, only an owner or admin can confirm (OQ-29). The API decides. */
export const isExceptionalDiscount = (percent: string) => new Exact(percent).greaterThan(5);

/**
 * Whether the price is above the MRP, which includes GST. With an unknown price basis, only a price that is above
 * it either way counts.
 */
export function exceedsMrp(unitPrice: string, gstRate: string, pricesIncludeTax: boolean | undefined, mrp: string) {
  const price = parse(unitPrice);
  const rate = parse(gstRate);
  if (!price) return false;
  const withTax = pricesIncludeTax === false && rate ? price.times(rate.plus(100)).dividedBy(100) : price;
  return withTax.greaterThan(mrp);
}

/** A selling price on another price basis, as the API converts it. */
export function onPriceBasis(price: string, gstRate: string, from: boolean, to: boolean): string {
  if (from === to) return price;
  const withTax = new Exact(gstRate).plus(100);
  const converted = to
    ? new Exact(price).times(withTax).dividedBy(100)
    : new Exact(price).times(100).dividedBy(withTax);
  return converted.toDecimalPlaces(4, Exact.ROUND_HALF_UP).toFixed();
}

interface LineQuantities {
  dispatchableQuantity: string;
  dispatchedQuantity: string;
}

/** What of a line of a confirmed sale is still to be dispatched: the rule of the API. */
export const pendingDispatch = ({ dispatchableQuantity, dispatchedQuantity }: LineQuantities) =>
  new Exact(dispatchableQuantity).minus(dispatchedQuantity).toFixed();

export { isPositive } from "@/lib/amounts";
export const addQuantities = (quantities: readonly string[]) =>
  sum(quantities.map((quantity) => parse(quantity) ?? ZERO)).toFixed();
