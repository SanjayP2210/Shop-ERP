import { type Decimal, ZERO, exact, fits, sum, toMoney } from "../../common/decimal.ts";
import { apportion, lineTotal } from "../../common/document-calculation.ts";
import { invalid } from "../../common/errors.ts";
import type { SupplyType } from "../../generated/prisma/enums.ts";

/** Enough to match a supplier who rounds the total to whole rupees, or each line in another way (OQ-07). */
const MAX_ROUND_OFF = exact(1);

export interface LineAmounts {
  quantity: Decimal;
  /** Without GST (OQ-06). */
  unitPrice: Decimal;
  lineDiscountAmount: Decimal;
  gstRate: Decimal;
}

interface Taxes {
  taxableAmount: Decimal;
  cgstAmount: Decimal;
  sgstAmount: Decimal;
  igstAmount: Decimal;
}

export interface CalculatedLine extends Taxes {
  grossAmount: Decimal;
  invoiceDiscountShare: Decimal;
  lineTotal: Decimal;
}

export interface Totals extends Taxes {
  totalTax: Decimal;
  roundOff: Decimal;
  grandTotal: Decimal;
}

export interface CalculatedPurchase {
  lines: CalculatedLine[];
  totals: Totals & { subtotal: Decimal; invoiceDiscountAmount: Decimal; discountAmount: Decimal };
}

/**
 * All amounts of a purchase, in the order of BR-15 and BR-16: gross, discounts, taxable value, then each tax
 * rounded half-up on each line. Totals are sums of the rounded lines.
 */
export function calculatePurchase(
  supplyType: SupplyType,
  items: readonly LineAmounts[],
  invoiceDiscountAmount: Decimal,
  roundOff: Decimal,
): CalculatedPurchase {
  const discounted = items.map(({ quantity, unitPrice, lineDiscountAmount }, index) => {
    const grossAmount = toMoney(exact(quantity).times(unitPrice));
    if (!fits(grossAmount, 2)) throw tooHigh(`items.${index}.unitPrice`);
    if (grossAmount.lessThan(lineDiscountAmount)) {
      throw invalid(
        "DISCOUNT_TOO_HIGH",
        `items.${index}.discountAmount`,
        "The discount is higher than the line amount",
      );
    }
    return { grossAmount, net: grossAmount.minus(lineDiscountAmount) };
  });
  const net = discounted.map((line) => line.net);
  if (sum(net).lessThan(invoiceDiscountAmount)) {
    throw invalid("DISCOUNT_TOO_HIGH", "invoiceDiscountAmount", "The discount is higher than the bill amount");
  }

  const shares = apportion(invoiceDiscountAmount, net);
  const lines = items.map(({ gstRate }, index) => {
    const invoiceDiscountShare = shares[index] ?? ZERO;
    const taxableAmount = (net[index] ?? ZERO).minus(invoiceDiscountShare);
    const taxes = { taxableAmount, ...taxOn(taxableAmount, gstRate, supplyType) };
    return {
      grossAmount: discounted[index]?.grossAmount ?? ZERO,
      invoiceDiscountShare,
      ...taxes,
      lineTotal: lineTotal(taxes),
    };
  });
  const subtotal = sum(lines.map(({ grossAmount }) => grossAmount));
  const discountAmount = sum(items.map((item) => item.lineDiscountAmount)).plus(invoiceDiscountAmount);
  if (!fits(subtotal, 2)) throw tooHigh("items");
  return { lines, totals: { subtotal, invoiceDiscountAmount, discountAmount, ...totalsOf(lines, roundOff) } };
}

/** Sums of the lines, for purchases and their returns. */
export function totalsOf(lines: readonly Taxes[], roundOff: Decimal): Totals {
  const total = (name: keyof Taxes) => sum(lines.map((line) => line[name]));
  const taxes = {
    taxableAmount: total("taxableAmount"),
    cgstAmount: total("cgstAmount"),
    sgstAmount: total("sgstAmount"),
    igstAmount: total("igstAmount"),
  };
  const totalTax = taxes.cgstAmount.plus(taxes.sgstAmount).plus(taxes.igstAmount);
  const grandTotal = taxes.taxableAmount.plus(totalTax).plus(roundOff);
  if (roundOff.abs().greaterThan(MAX_ROUND_OFF)) {
    throw invalid("ROUND_OFF_TOO_HIGH", "roundOff", `The round-off can be at most ${MAX_ROUND_OFF.toFixed(2)}`);
  }
  if (grandTotal.isNegative()) throw invalid("ROUND_OFF_TOO_HIGH", "roundOff", "The total would be negative");
  if (!fits(grandTotal, 2)) throw tooHigh("items");
  return { ...taxes, totalTax, roundOff, grandTotal };
}

function taxOn(taxable: Decimal, gstRate: Decimal, supplyType: SupplyType): Omit<Taxes, "taxableAmount"> {
  const tax = (rate: Decimal) => toMoney(exact(taxable).times(rate).dividedBy(100));
  if (supplyType === "INTER_STATE") return { cgstAmount: ZERO, sgstAmount: ZERO, igstAmount: tax(gstRate) };
  const half = tax(exact(gstRate).dividedBy(2));
  return { cgstAmount: half, sgstAmount: half, igstAmount: ZERO };
}

const tooHigh = (field: string) => invalid("AMOUNT_TOO_HIGH", field, "The amount is too high to record");
