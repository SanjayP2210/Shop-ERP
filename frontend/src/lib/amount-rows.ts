import { Decimal } from "decimal.js";

export interface DocumentAmounts {
  subtotal?: string;
  invoiceDiscountAmount?: string;
  discountAmount?: string;
  taxableAmount?: string;
  cgstAmount?: string;
  sgstAmount?: string;
  igstAmount?: string;
  totalTax?: string;
  roundOff?: string;
  grandTotal?: string;
}

export interface AmountOptions {
  amounts: DocumentAmounts;
  /** False while it is not known which GST applies. */
  isTaxDivided?: boolean;
  /** Shows the discounts of the lines apart from the one on the whole document. */
  splitsDiscount?: boolean;
  subtotalLabel?: string;
  /** False on a document that has no GST by its nature. */
  isTaxShown?: boolean;
}

/** The label of the subtotal if prices include GST. */
export const SUBTOTAL_WITH_GST = "Amount before discount, with GST";

const isZero = (value: string | undefined) => value !== undefined && new Decimal(value).isZero();

/** How the grand total of a document comes about, on the screen and in a PDF. */
export function amountRows({
  amounts,
  isTaxDivided = true,
  splitsDiscount = false,
  subtotalLabel = "Amount before discount",
  isTaxShown = true,
}: AmountOptions): { label: string; value: string | undefined }[] {
  const { discountAmount, invoiceDiscountAmount } = amounts;
  const whole = splitsDiscount ? invoiceDiscountAmount : undefined;
  const lines = discountAmount === undefined ? undefined : new Decimal(discountAmount).minus(whole ?? 0).toFixed();
  const negated = (value: string | undefined) => value && new Decimal(value).negated().toFixed();
  const rows: { label: string; value: string | undefined; isShown: boolean }[] = [
    { label: subtotalLabel, value: amounts.subtotal, isShown: amounts.subtotal !== undefined },
    {
      label: whole === undefined ? "Discount" : "Line discounts",
      value: negated(lines),
      isShown: lines !== undefined && !isZero(lines),
    },
    { label: "Discount on the whole bill", value: negated(whole), isShown: whole !== undefined && !isZero(whole) },
    { label: "Taxable amount", value: amounts.taxableAmount, isShown: isTaxShown },
    { label: "CGST", value: amounts.cgstAmount, isShown: isTaxDivided && !isZero(amounts.cgstAmount) },
    { label: "SGST", value: amounts.sgstAmount, isShown: isTaxDivided && !isZero(amounts.sgstAmount) },
    { label: "IGST", value: amounts.igstAmount, isShown: isTaxDivided && !isZero(amounts.igstAmount) },
    { label: "Total GST", value: amounts.totalTax, isShown: isTaxShown },
    { label: "Round-off", value: amounts.roundOff, isShown: !isZero(amounts.roundOff) },
  ];
  return rows.filter(({ isShown }) => isShown).map(({ label, value }) => ({ label, value }));
}
