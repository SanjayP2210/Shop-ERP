import { type Decimal, ZERO, exact, fits, sum, toMoney, toUnitCost } from "../../common/decimal.ts";
import { type TaxAmounts, apportion, lineTotal } from "../../common/document-calculation.ts";
import { invalid } from "../../common/errors.ts";
import type { SupplyType } from "../../generated/prisma/enums.ts";

/** Above this, in percent of the whole invoice, a discount needs `sales:authorize-discount` (OQ-29). */
export const EXCEPTIONAL_DISCOUNT_PERCENT = exact(5);

export interface SaleLineInput {
  quantity: Decimal;
  /** With or without GST, as the invoice says. */
  unitPrice: Decimal;
  /** The selling price of the product, on the same basis. */
  listPrice: Decimal;
  lineDiscountAmount: Decimal;
  gstRate: Decimal;
  /** That of the product, which its list price includes if the prices of the invoice do. */
  listGstRate: Decimal;
}

export interface CalculatedSaleLine extends TaxAmounts {
  grossAmount: Decimal;
  invoiceDiscountShare: Decimal;
  lineTotal: Decimal;
}

export interface CalculatedSale {
  lines: CalculatedSaleLine[];
  totals: TaxAmounts & {
    subtotal: Decimal;
    invoiceDiscountAmount: Decimal;
    discountAmount: Decimal;
    totalTax: Decimal;
    roundOff: Decimal;
    grandTotal: Decimal;
    effectiveDiscountPercent: Decimal;
  };
}

/**
 * All amounts of a sale. Tax is rounded half-up to paise on each line (BR-16), and only the total of the
 * invoice is rounded to whole rupees, half up, with the difference kept as its round-off (OQ-07).
 */
export function calculateSale(
  supplyType: SupplyType,
  pricesIncludeTax: boolean,
  items: readonly SaleLineInput[],
  invoiceDiscountAmount: Decimal,
): CalculatedSale {
  const discounted = items.map(({ quantity, unitPrice, lineDiscountAmount }, index) => {
    const grossAmount = toMoney(exact(quantity).times(unitPrice));
    if (!fits(grossAmount, 2)) throw tooHigh(`items.${index}.unitPrice`);
    if (grossAmount.lessThan(lineDiscountAmount)) {
      const message = "The discount is higher than the line amount";
      throw invalid("DISCOUNT_TOO_HIGH", `items.${index}.discountAmount`, message);
    }
    return { grossAmount, net: grossAmount.minus(lineDiscountAmount) };
  });
  const net = discounted.map((line) => line.net);
  if (sum(net).lessThan(invoiceDiscountAmount)) {
    throw invalid("DISCOUNT_TOO_HIGH", "invoiceDiscountAmount", "The discount is higher than the invoice amount");
  }

  const shares = apportion(invoiceDiscountAmount, net);
  const lines = items.map(({ gstRate }, index) => {
    const invoiceDiscountShare = shares[index] ?? ZERO;
    const amount = (net[index] ?? ZERO).minus(invoiceDiscountShare);
    const taxes = taxOf(amount, exact(gstRate), supplyType, pricesIncludeTax);
    const grossAmount = discounted[index]?.grossAmount ?? ZERO;
    return { grossAmount, invoiceDiscountShare, ...taxes, lineTotal: lineTotal(taxes) };
  });

  const total = (name: keyof TaxAmounts) => sum(lines.map((line) => line[name]));
  const taxes = {
    taxableAmount: total("taxableAmount"),
    cgstAmount: total("cgstAmount"),
    sgstAmount: total("sgstAmount"),
    igstAmount: total("igstAmount"),
  };
  const totalTax = taxes.cgstAmount.plus(taxes.sgstAmount).plus(taxes.igstAmount);
  const beforeRoundOff = taxes.taxableAmount.plus(totalTax);
  const grandTotal = beforeRoundOff.toDecimalPlaces(0, 4); // ROUND_HALF_UP
  const subtotal = sum(lines.map(({ grossAmount }) => grossAmount));
  if (!fits(subtotal, 2) || !fits(grandTotal, 2)) throw tooHigh("items");

  return {
    lines,
    totals: {
      ...taxes,
      subtotal,
      invoiceDiscountAmount,
      discountAmount: sum(items.map((item) => item.lineDiscountAmount)).plus(invoiceDiscountAmount),
      totalTax,
      roundOff: grandTotal.minus(beforeRoundOff),
      grandTotal,
      effectiveDiscountPercent: effectiveDiscount(pricesIncludeTax, items, net, invoiceDiscountAmount),
    },
  };
}

/**
 * A selling price of a product on the price basis of an invoice. The setting of the business says whether its
 * prices include GST, and a draft made before that setting changed keeps its own basis.
 */
export function onPriceBasis(price: Decimal, gstRate: Decimal, from: boolean, to: boolean): Decimal {
  if (from === to) return exact(price);
  const withTax = exact(gstRate).plus(100);
  return toUnitCost(to ? exact(price).times(withTax).dividedBy(100) : exact(price).times(100).dividedBy(withTax));
}

/** The taxes within (prices with GST) or on top of (without) an amount that is left after discounts. */
function taxOf(amount: Decimal, gstRate: Decimal, supplyType: SupplyType, inclusive: boolean): TaxAmounts {
  const divisor = inclusive ? gstRate.plus(100) : exact(100);
  const tax = (rate: Decimal) => toMoney(exact(amount).times(rate).dividedBy(divisor));
  const intra = supplyType === "INTRA_STATE";
  const half = intra ? tax(gstRate.dividedBy(2)) : ZERO;
  const igstAmount = intra ? ZERO : tax(gstRate);
  const taxableAmount = inclusive ? amount.minus(half).minus(half).minus(igstAmount) : amount;
  return { taxableAmount, cgstAmount: half, sgstAmount: half, igstAmount };
}

/**
 * How far the whole invoice is below the list prices of its goods, in percent (OQ-29):
 *
 *   (list value - sold value) / list value x 100, both without GST
 *
 * The list value of a line is quantity x list price, the sold value is what is left of the line after its
 * discount and its share of the invoice discount. Tax is taken out exactly, not as rounded on the lines, so
 * that rounding cannot turn 5 percent into more. Lines sold above their list price lower the result.
 *
 * The list price contains the GST of the product, and what is left of the line that of the line, which can have
 * another rate. So each is taken out at its own rate, or a changed rate would hide a discount or look like one.
 *
 * Goods without a list price cannot be measured. They are left out, so that they neither offset nor dilute
 * the discount of the others, against which the whole invoice discount then counts.
 */
function effectiveDiscount(
  inclusive: boolean,
  items: readonly SaleLineInput[],
  net: readonly Decimal[],
  invoiceDiscountAmount: Decimal,
): Decimal {
  const priced = items
    .map((item, index) => ({ ...item, net: net[index] ?? ZERO }))
    .filter(({ listPrice }) => !listPrice.isZero());
  const netTotal = sum(priced.map((line) => line.net));
  let list = ZERO;
  let sold = ZERO;
  for (const line of priced) {
    const share = netTotal.isZero() ? ZERO : exact(invoiceDiscountAmount).times(line.net).dividedBy(netTotal);
    const withoutTax = (amount: Decimal, rate: Decimal) =>
      inclusive ? amount.times(100).dividedBy(exact(rate).plus(100)) : amount;
    list = list.plus(withoutTax(toMoney(exact(line.quantity).times(line.listPrice)), line.listGstRate));
    sold = sold.plus(withoutTax(line.net.minus(share), line.gstRate));
  }
  if (list.isZero() || !sold.lessThan(list)) return ZERO;
  // First to 10 decimals, to drop what division leaves over. Then up, so that what is above 5 stays above it.
  const percent = list.minus(sold).times(100).dividedBy(list).toDecimalPlaces(10, 4).toDecimalPlaces(4, 2);
  return percent.greaterThan(100) ? exact(100) : percent;
}

export const isExceptionalDiscount = (percent: Decimal): boolean =>
  exact(percent).greaterThan(EXCEPTIONAL_DISCOUNT_PERCENT);

/** Whether a unit price, once it includes GST, is above the MRP, which always does (BR-14). */
export function exceedsMrp(unitPrice: Decimal, gstRate: Decimal, inclusive: boolean, mrp: Decimal): boolean {
  const withTax = inclusive ? exact(unitPrice) : exact(unitPrice).times(exact(gstRate).plus(100)).dividedBy(100);
  return withTax.greaterThan(mrp);
}

const tooHigh = (field: string) => invalid("AMOUNT_TOO_HIGH", field, "The amount is too high to record");
