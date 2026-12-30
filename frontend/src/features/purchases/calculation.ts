import type { Decimal } from "decimal.js";
import { Exact, ZERO, apportion, parse, sum, toMoney } from "@/lib/amounts";
import type { SupplyType } from "./api";

// A preview of what the API calculates, in the same order and with the same rounding, so that a mistake is
// noticed while typing. Nothing of it is sent: the API works out every amount itself. The originals are
// backend/src/modules/purchases/purchase-calculation.ts and backend/src/common/document-calculation.ts.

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
  /** In the order of the bill. */
  lines: PreviewLine[];
}

export interface PreviewLine {
  taxableAmount: string;
  taxAmount: string;
  total: string;
}

/** Quantity times price, less the discount of the line. Undefined while something is missing or wrong. */
export function lineAmount({ quantity, unitPrice, discountAmount }: LineValues): string | undefined {
  const amounts = [parse(quantity), parse(unitPrice), parse(discountAmount, { empty: true })] as const;
  const [count, price, discount] = amounts;
  if (!count || !price || !discount) return undefined;
  const net = toMoney(count.times(price)).minus(discount);
  return net.isNegative() ? undefined : net.toFixed(2);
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
    lines: taxed.map((line) => {
      const tax = line.half.times(2).plus(line.igst);
      return { taxableAmount: text(line.taxable), taxAmount: text(tax), total: text(line.taxable.plus(tax)) };
    }),
  };
}

export { creditOf, exceedsReturnable, isMore, returnable } from "@/lib/amounts";
