import type { BusinessDate } from "../../common/business-date.ts";
import { type Decimal, ZERO, exact } from "../../common/decimal.ts";
import { invalid } from "../../common/errors.ts";

export interface BillDetails {
  amount: string;
  billNumber?: string | null;
  billDate?: BusinessDate | null;
  payeeGstin?: string | null;
  taxableAmount?: string | null;
  cgstAmount?: string | null;
  sgstAmount?: string | null;
  igstAmount?: string | null;
  roundOff?: string | null;
}

export interface GstDetails {
  taxableAmount: Decimal;
  cgstAmount: Decimal;
  sgstAmount: Decimal;
  igstAmount: Decimal;
  roundOff: Decimal;
}

const AMOUNTS = ["taxableAmount", "cgstAmount", "sgstAmount", "igstAmount"] as const;

/**
 * The details of GST as they are on the bill, or null without GST (CB-11). They are copied by hand into the external
 * GST software, so they are complete and add up exactly. Nothing is calculated or corrected, and no rate is checked.
 */
export function gstOf(bill: BillDetails): GstDetails | null {
  if (bill.billNumber != null && bill.billDate == null) {
    throw invalid("BILL_DATE_REQUIRED", "billDate", "Enter the date on the bill");
  }
  const missing = AMOUNTS.filter((field) => bill[field] == null);
  if (missing.length === AMOUNTS.length) {
    if (bill.roundOff == null) return null;
    throw invalid("GST_DETAILS_INCOMPLETE", "roundOff", "A round-off is only for a bill with GST");
  }
  if (missing.length > 0) {
    throw invalid(
      "GST_DETAILS_INCOMPLETE",
      missing[0]!,
      "Enter all amounts of the bill, and 0 for a tax it does not have",
    );
  }
  for (const field of ["payeeGstin", "billNumber", "billDate"] as const) {
    if (bill[field] == null) {
      throw invalid("GST_BILL_DETAILS_REQUIRED", field, "A bill with GST needs a GSTIN, a number and a date");
    }
  }
  const gst: GstDetails = {
    taxableAmount: exact(bill.taxableAmount!),
    cgstAmount: exact(bill.cgstAmount!),
    sgstAmount: exact(bill.sgstAmount!),
    igstAmount: exact(bill.igstAmount!),
    roundOff: exact(bill.roundOff ?? ZERO),
  };
  const { taxableAmount, cgstAmount, sgstAmount, igstAmount, roundOff } = gst;
  if (taxableAmount.isZero()) throw invalid("GST_INVALID", "taxableAmount", "The taxable amount must be above 0");
  const [central, integrated] = [!cgstAmount.isZero() || !sgstAmount.isZero(), !igstAmount.isZero()];
  if (central === integrated) {
    throw invalid("GST_INVALID", "igstAmount", "A bill has either IGST, or CGST with SGST");
  }
  if (!cgstAmount.equals(sgstAmount)) throw invalid("GST_INVALID", "sgstAmount", "CGST and SGST must be equal");
  if (roundOff.abs().greaterThan(1)) {
    throw invalid("ROUND_OFF_TOO_HIGH", "roundOff", "The round-off must be from -1.00 to 1.00");
  }
  const total = taxableAmount.plus(cgstAmount).plus(sgstAmount).plus(igstAmount).plus(roundOff);
  if (!total.equals(bill.amount)) {
    const message = `The bill adds up to ${total.toFixed(2)}, and not to the amount`;
    throw invalid("GST_TOTAL_MISMATCH", "amount", message);
  }
  return gst;
}
